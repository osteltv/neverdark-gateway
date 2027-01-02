"""Run from a built Neverdark checkout with Python Playwright and Microsoft Edge."""
import json
import os
import re
import secrets
import socket
import subprocess
import tempfile
import time
from pathlib import Path

from playwright.sync_api import sync_playwright, expect


def exercise(browser, base):
    context = browser.new_context(base_url=base, service_workers="block")
    context.route("**/*", lambda route: route.continue_()
                  if route.request.url.startswith(base + "/") else route.abort())
    page = context.new_page()
    page.set_default_timeout(8000)
    for _ in range(100):
        if gateway.poll() is not None:
            raise RuntimeError("Temporary gateway exited during startup")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=.2):
                break
        except OSError:
            time.sleep(.15)
    else:
        raise TimeoutError("Gateway did not start")
    page.goto("/")
    picker = page.locator("#ndg-language")
    picker.select_option("ru")
    expect(page.get_by_role("heading", name="Создайте учётную запись администратора")).to_be_visible()
    page.get_by_label("Имя пользователя", exact=True).fill("draft-user")
    picker.select_option("ar")
    expect(page.get_by_label("اسم المستخدم", exact=True)).to_have_value("draft-user")
    expect(page.get_by_role("checkbox", name="البقاء مسجلاً على هذا الجهاز")).to_be_checked()
    expect(page.get_by_text("مسؤول محلي واحد. لا توجد كلمة مرور افتراضية.")).to_be_visible()
    picker.select_option("en")
    response = context.request.post("/api/auth/setup", data={
        "username": "browsercheck", "password": secrets.token_urlsafe(24)
    }, max_redirects=0)
    if response.status != 200:
        raise RuntimeError(f"Temporary setup returned {response.status}")
    page.goto("/")
    catalog = json.loads(Path("web/src/i18n/catalog.json").read_text(encoding="utf8"))
    for language in ("ru", "yo", "en"):
        picker.select_option(language)
        for key in ["Add a provider key or local server, then test the connection.", "Discover models. Prices stay unknown until configured.", "Use an alias to route requests to selected models.", "Issue a separate key to track each client's usage.", "Test the route in the Playground. Provider charges may apply.", "Your apps use Neverdark Gateway to send requests to models you choose. Provider keys stay encrypted on this device."]:
            expect(page.get_by_text(catalog[language]["messages"][key], exact=False).first).to_be_visible()
    page.get_by_role("button", name="Begin setup").click()
    page.get_by_role("button", name="Continue", exact=True).click()
    draft = page.get_by_placeholder("openai", exact=True)
    draft.fill("unsaved-provider")
    picker.select_option("ar")
    expect(page.get_by_role("button", name="سأفعل ذلك لاحقًا")).to_be_visible()
    expect(draft).to_have_value("unsaved-provider")
    picker.select_option("en")
    expect(draft).to_have_value("unsaved-provider")

    def fail_write(route):
        if route.request.method == "PATCH":
            route.fulfill(status=503, json={"error": {"message": "Test save failed"}})
        else:
            route.fallback()

    settings = "**/api/system/settings"
    leave = page.get_by_role("button", name="I'll do this later")
    page.route(settings, fail_write)
    for action in [page.get_by_role("button", name="Skip for now"), leave]:
        with page.expect_response(lambda r: r.request.method == "PATCH" and r.status == 503):
            action.click()
        expect(page.get_by_role("alert")).to_contain_text("Save failed")
        expect(page.get_by_role("alert")).not_to_contain_text("Test save failed")
        expect(draft).to_have_value("unsaved-provider")
        expect(page).to_have_url(base + "/setup")
    page.unroute(settings, fail_write)
    page.get_by_role("button", name="Skip for now").click()
    expect(draft).to_have_count(0)
    page.route(settings, fail_write)
    leave.click()
    expect(page.get_by_role("alert")).to_contain_text("Save failed")
    expect(page.get_by_role("alert")).not_to_contain_text("Test save failed")
    expect(page).to_have_url(base + "/setup")
    page.unroute(settings, fail_write)
    leave.click()
    expect(page).to_have_url(base + "/")
    print("PASS failed step and exit writes preserve input and retry succeeds")

    models = ["@cf/test/first", "@cf/test/second"]
    fixture = dict(id="workers", name="workers", kind="openai", enabled=True, workersAI=True,
                   baseUrl="https://api.cloudflare.com/client/v4/accounts/fixture/ai/v1",
                   testModels=models, modelCount=2, enabledModelCount=2, hasApiKey=True, lastTestOk=None)
    page.route("**/api/providers", lambda r: r.fulfill(json={"providers":[fixture],"circuits":[]}))
    tests = []
    def probe(route):
        tests.append(route.request.post_data_json)
        route.fulfill(json={"ok":True})
    page.route("**/api/providers/workers/test", probe)
    page.goto("/providers")
    selector = page.get_by_role("combobox", name=re.compile("Model.*workers"))
    button = page.get_by_role("button", name="Test connection", exact=True)
    expect(selector).to_have_value(models[0])
    expect(button).to_be_enabled()
    page.once("dialog", lambda d: d.dismiss())
    button.click()
    assert not tests
    selector.select_option(models[1])
    page.once("dialog", lambda d: d.accept())
    button.click()
    expect(page.get_by_text("Last test passed", exact=True).first).to_be_visible()
    assert tests == [{"model":models[1],"confirmInference":True}]
    selector.select_option("")
    page.get_by_placeholder("@cf/…").fill("@cf/test/manual")
    expect(button).to_be_enabled()
    page.unroute("**/api/providers/workers/test")
    page.route("**/api/providers/workers/models", lambda r: r.fulfill(json={"models":[
        dict(id="one", modelId=models[0], enabled=True)]}))
    page.route("**/api/routes", lambda r: r.fulfill(json={"routes":[],"automatic":[
        dict(providerId="workers",model="*",destination="test",local=False,count=1,name="workers")]}))
    page.goto("/routes")
    page.get_by_role("button",name="New route",exact=True).first.click()
    save = page.get_by_role("button",name="Create route",exact=True).last
    expect(save).to_be_disabled()
    alias = page.locator("input[required]")
    expect(alias).to_have_value("")
    alias.fill("x")
    expect(save).to_be_disabled()
    alias.fill("coding")
    expect(save).to_be_enabled()
    provider_select=page.get_by_role("combobox",name="Provider",exact=True)
    model_select=page.get_by_role("combobox",name="Model",exact=True)
    for width in [1280, 420]:
        page.set_viewport_size({"width":width,"height":900})
        expect(model_select).to_have_value(models[0])
        p,m=provider_select.bounding_box(),model_select.bounding_box()
        assert p["width"] >= 115 and m["width"] >= 185 and (p["x"]+p["width"]<=m["x"] or p["y"]+p["height"]<=m["y"]), (p,m)
    page.set_viewport_size({"width":1280,"height":900})
    page.get_by_role("combobox",name="Strategy").select_option("auto")
    expect(save).to_be_disabled()
    remote = page.get_by_role("checkbox", name=re.compile("workers"))
    expect(remote).not_to_be_checked()
    remote.check()
    expect(save).to_be_enabled()
    page.get_by_role("button",name="Cancel",exact=True).click()
    page.unroute("**/api/routes")
    page.unroute("**/api/providers/workers/models")
    print("PASS manual target layout, alias validation and explicit remote approval")
    page.unroute("**/api/providers")
    page.goto("/")
    print("PASS Workers AI saved selection, consent and manual fallback")

    state = {"state": "idle", "autoCheck": True, "installedVersion": "0.2.3"}
    page.route("**/api/system/updates", lambda route: route.fulfill(json={"update": state}))
    page.reload()
    expect(page.get_by_role("heading", name="Getting started")).to_be_visible()
    banner = page.get_by_role("status").filter(has_text="Update settings")
    state["state"] = "checking"
    expect(banner).to_contain_text("Checking for updates", timeout=10000)
    state.update(state="available", available={"version": "9.9.9"})
    expect(banner).to_contain_text("Update failed", timeout=10000)
    state.update(available={"version":"9.9.9","sha256":"a"*64,"minimumVersion":"0.2.3"})
    link = page.get_by_role("link", name="View update")
    expect(link).to_be_visible(timeout=10000)
    expect(link).to_have_attribute("href", "/settings?section=system")
    state.update(state="up-to-date", available=None)
    expect(link).to_have_count(0, timeout=10000)
    state.update(state="failed", error={"message": "Test feed unreachable"})
    expect(banner).to_contain_text("Update failed", timeout=10000)
    expect(banner).not_to_contain_text("Test feed unreachable")
    def offline(route):
        route.abort()
    page.route("**/api/system/updates", offline)
    expect(banner).to_contain_text("Update status unavailable", timeout=10000)
    state.update(state="up-to-date", error=None)
    page.unroute("**/api/system/updates", offline)
    expect(banner).to_have_count(0, timeout=10000)
    print("PASS delayed checking, available, up-to-date and failed without reload")

    assert len(catalog) == 44
    assert catalog["yo"]["messages"]["Language"] == "Èdè"
    page.goto("/settings")
    language = page.locator("#ndg-language")
    expect(language).to_have_value("en")
    expect(language.locator("option")).to_have_count(44)
    for code, resource in catalog.items():
        messages = resource["messages"]
        assert messages.keys() == catalog["en"]["messages"].keys() and all(v.strip() for v in messages.values())
        language.select_option(code)
        expect(page.locator("html")).to_have_attribute("lang",code)
        rtl = code in ("ar","he","fa","ur")
        expect(page.locator("html")).to_have_attribute("dir","rtl" if rtl else "ltr")
        themes = page.get_by_role("radiogroup", name=messages["Appearance"], exact=True)
        for key in ("Light background","Original theme","Follows your system"):
            expect(themes).to_contain_text(messages[key])
        separator = page.get_by_role("separator", name=messages["Resize sidebar"])
        expect(separator).to_be_visible()
        if code in ("en", "ar"):
            separator.press("Home")
            initial = int(separator.get_attribute("aria-valuenow"))
            separator.press("ArrowLeft" if rtl else "ArrowRight")
            expect(separator).to_have_attribute("aria-valuenow", str(initial + 10))
            separator.press("Home")
        expect(page.locator("main h1")).to_have_text(messages["Settings"])
        expect(page.locator('aside a[href="/providers"]')).to_have_text(messages["Providers"])
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), code
        assert page.locator("aside nav a").evaluate_all("els => els.every(e => e.scrollWidth <= e.clientWidth+1)"), code
    language.select_option("yo")
    state.update(state="available", available={"version":"9.9.9","sha256":"a"*64,"minimumVersion":"0.2.3"})
    offer = page.get_by_role("link", name="Wo àtúnṣe")
    expect(offer).to_be_visible(timeout=10000)
    expect(page.get_by_role("button", name=catalog["yo"]["messages"]["Dismiss the update notification"])).to_be_visible()
    expect(offer.locator("..")).to_contain_text("9.9.9")
    language.select_option("ar")
    expect(page.get_by_role("link",name="عرض التحديث")).to_be_visible()
    expect(page.get_by_role("button", name=catalog["ar"]["messages"]["Dismiss the update notification"])).to_be_visible()
    language.select_option("yo")
    state.update(state="up-to-date", available=None)
    page.reload()
    expect(language).to_have_value("yo")
    expect(page.locator("main h1")).to_have_text("Ètò")
    for code in ("ru", "ar", "yo"):
        page.goto("/settings")
        language.select_option(code)
        expect(page.locator("html")).to_have_attribute("lang", code)
        page.locator('aside a[href="/requests"]').click()
        for key in ("All", "Succeeded", "Failed"):
            expect(page.locator("main").get_by_role("button", name=catalog[code]["messages"][key], exact=True)).to_be_visible()
        for path, key in (("routes", "Use an alias to route requests to selected models."),
                          ("playground", "No models available yet"),
                          ("providers", "Provider keys are encrypted on this device.")):
            page.locator(f'aside a[href="/{path}"]').click()
            expect(page.locator("main").get_by_text(catalog[code]["messages"][key], exact=True).first).to_be_visible()
        page.locator("main").get_by_role("button", name=catalog[code]["messages"]["Add a provider"], exact=True).first.click()
        expect(page.get_by_text(catalog[code]["messages"]["Fetch models from the provider after saving."], exact=True)).to_be_visible()
        page.goto("/clients")
        expect(page.locator("main").get_by_role("button", name=catalog[code]["messages"]["Register client"], exact=True)).to_be_visible()
        page.goto("/settings?section=privacy")
        for key in ("Off stops metadata logging. Counts, costs and budgets still apply. Prompts and replies are never stored.",
                    "While running, keeps seven scheduled copies. Other copies stay until deleted."):
            expect(page.get_by_text(catalog[code]["messages"][key], exact=True)).to_be_visible()
        page.goto("/settings?section=system")
        expect(page.get_by_text(catalog[code]["messages"]["Updates preserve data and keys."], exact=False).first).to_be_visible()
    dialogs = []
    def dismiss_clear(dialog):
        dialogs.append(dialog.message)
        dialog.dismiss()
    page.goto("/settings?section=privacy")
    page.once("dialog",dismiss_clear)
    page.get_by_role("button",name=catalog["yo"]["messages"]["Clear log"],exact=True).click()
    assert dialogs == [catalog["yo"]["messages"]["Delete all requests? Spending recorded against keys will be kept."]]
    page.goto("/settings")
    # Restore persistent browser state into a separate session with no live React tree.
    reopened = browser.new_context(base_url=base,storage_state=context.storage_state(),service_workers="block")
    reopened.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
    second = reopened.new_page()
    second.goto("/settings")
    expect(second.locator("#ndg-language")).to_have_value("yo")
    reopened.close()
    page.evaluate("localStorage.setItem('ndg-language','invalid'); document.cookie='ndg-language=invalid; Path=/'")
    page.reload()
    expect(language).to_have_value("en")
    state.update(state="downloaded", trustKeyConfigured=True, trustKeyFingerprint="test",
                 canInstall=True, available={"version":"9.9.9","sha256":"a"*64,"minimumVersion":"0.2.3"})
    attempts = []
    def intercept_install(route):
        attempts.append(route.request.post_data_json)
        route.fulfill(json={"update":dict(state,state="installing")})
    page.route("**/api/system/updates/install",intercept_install)
    state.update(state="up-to-date", autoCheck=True)
    page.goto("/settings?section=system")
    expect(page.get_by_text("Installed version", exact=True).first).to_be_visible()
    state.update(state="downloaded")
    install = page.get_by_role("button", name="Install verified update")
    expect(install).to_be_visible(timeout=12000)
    assert not attempts
    install.click()
    expect(install).to_have_count(0)
    assert attempts == [{"version":"9.9.9","sha256":"a"*64}]
    print("PASS recovered installer requires an explicit action bound to version and digest")
    print("PASS 44 languages, navigation, direction, layout, reload and invalid preference fallback")
    page.goto("/clients")
    page.get_by_role("button", name="Register client", exact=True).click()
    page.get_by_placeholder("my-app").fill("Fixture agent")
    expect(page.get_by_placeholder("25")).to_have_value("0")
    page.get_by_role("button", name="Register client · Issue key", exact=True).click()
    secret = page.locator(".scrim code").inner_text()
    page.keyboard.press("Escape")
    setup = page.locator("details").filter(has=page.locator('input[type="password"]'))
    setup.locator("summary").click()
    for theme in ("light","dark"):
        page.evaluate("value => document.documentElement.dataset.theme = value", theme)
        expect(setup.locator("pre")).to_be_visible()
        assert setup.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    field = setup.locator("input")
    test = setup.get_by_role("button", name="Test connection", exact=True)
    field.fill("invalid")
    test.click()
    expect(setup.get_by_role("status")).to_contain_text("Check the key and base URL.")
    field.fill(secret)
    test.click()
    expect(setup.get_by_role("status")).to_contain_text("Budget reached")
    expect(field).to_have_value("")
    example = json.loads(setup.locator("pre").inner_text())
    assert example["client"] == "fixture-agent" and example["verify"] == base + "/v1/gateway/agent/verify"
    assert secret not in json.dumps(example)
    page.once("dialog",lambda dialog:dialog.accept())
    page.get_by_role("button",name="Revoke key",exact=True).first.click()
    expect(setup).to_have_count(0)
    assert context.request.get(base+"/v1/gateway/agent",headers={"Authorization":"Bearer "+secret}).status == 401
    print("PASS custom agent registration, invalid key, zero-budget verification, safe configuration and revocation")
    context.close()


if __name__ == "__main__":
    if not Path("web/dist/index.html").exists():
        raise SystemExit("Run npm run build in the gateway repository first.")
    with tempfile.TemporaryDirectory(prefix="ndg-browser-") as data, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=True)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        env = {k: v for k, v in os.environ.items()
               if k.upper() in {"PATH", "SYSTEMROOT", "TEMP", "TMP", "WINDIR", "COMSPEC"}}
        env.update(NDG_DATA_DIR=data, NDG_START="1", PORT=str(port), HOST="127.0.0.1", LOG_LEVEL="silent")
        gateway = subprocess.Popen(["node", "--import", "tsx", "server/src/index.ts"],
                                   env=env, stdout=subprocess.DEVNULL)
        try:
            exercise(browser, f"http://127.0.0.1:{port}")
        finally:
            gateway.terminate()
            gateway.wait(timeout=10)
            browser.close()
