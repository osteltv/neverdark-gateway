"""Exercise real installed applications only on an ephemeral Windows runner."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import expect, sync_playwright

if (os.name != 'nt' or os.getenv('RUNNER_ENVIRONMENT') != 'github-hosted'
        or os.getenv('GITHUB_ACTIONS') != 'true' or not __debug__):
    raise SystemExit('Requires disposable hosted Windows with assertions enabled')

import winreg

baseline = os.environ.get("NDG_TEST_BASELINE", "0.2.4")
current = json.loads(Path('package.json').read_text())['version']
target = Path(os.environ['LOCALAPPDATA']) / 'Programs/Neverdark Gateway'
profile = Path(os.environ['APPDATA']) / 'Neverdark Gateway'
record = profile / 'data/desktop-gateway.pid'
tmp = Path(os.environ['RUNNER_TEMP'])
account = dict(username='acceptance', password=secrets.token_hex(24), remember=True)
# Force the credential guard to defer the last "e" in the streamed word.
secret = 'e' + secrets.token_hex(24)
calls = []
cancelled = threading.Event()


class Provider(BaseHTTPRequestHandler):
    def handle(self):
        # Chromium may close an idle preconnected socket on shutdown.
        try:
            super().handle()
        except ConnectionResetError:
            if getattr(self,'requestline',None):
                raise

    def log_message(self, *args):
        pass

    def reply(self, data):
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def do_GET(self):
        assert self.path == '/v1/models'
        self.reply({'data': [{'id': 'local-model'}]})

    def do_POST(self):
        assert self.headers.get('Authorization') == 'Bearer ' + secret
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert body['model'] == 'local-model'
        calls.append(self.path)
        if self.path == '/v1/responses':
            self.reply(dict(id='resp_fixture', object='response', status='completed', output=[
                dict(id='msg_fixture', type='message', role='assistant', status='completed',
                     content=[dict(type='output_text', text='fixture', annotations=[])])],
                usage=dict(input_tokens=2, output_tokens=1, total_tokens=3)))
            return
        assert self.path == '/v1/chat/completions'
        usage = dict(prompt_tokens=2, completion_tokens=1, total_tokens=3)
        if not body.get('stream'):
            self.reply(dict(choices=[dict(index=0, message=dict(role='assistant', content='fixture'),
                                          finish_reason='stop')], usage=usage))
            return
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        def event(data):
            self.wfile.write(('data: ' + json.dumps(data) + '\n\n').encode())
            self.wfile.flush()
        event(dict(choices=[dict(index=0, delta=dict(content='fixture'))]))
        if body['messages'][0]['content'] == 'cancel':
            self.connection.settimeout(12)
            try:
                if not self.connection.recv(1):
                    cancelled.set()
            except ConnectionResetError:
                cancelled.set()
            return
        event(dict(choices=[dict(index=0, delta={}, finish_reason='stop')]))
        event(dict(choices=[], usage=usage))
        self.wfile.write(b'data: [DONE]\n\n')


def install(version):
    setup = tmp / f'Neverdark-Gateway-Setup-{version}.exe'
    with setup.open('rb') as src:
        assert hashlib.file_digest(src, 'sha256').hexdigest() == Path(str(setup)+'.sha256').read_text().strip().lower()
    subprocess.run([setup, '/S'], check=True, timeout=240)
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Neverdark Gateway') as key:
        assert winreg.QueryValueEx(key, 'Version')[0] == version
        assert Path(winreg.QueryValueEx(key, 'InstallDir')[0]) == target
    root = Path('.') if version == current else Path('prior')
    assert (target/'resources/payload/update-public-key.txt').read_bytes() == (root/'packaging/update-public-key.txt').read_bytes()
    assert (profile.parent/'Microsoft/Windows/Start Menu/Programs/Neverdark Gateway/Neverdark Gateway.lnk').exists()
    assert not (target/'.ndg-pending').exists()
    print('PASS installed version, path, Start menu, trust key', version)


def remove():
    # NSIS relaunches a temporary copy. Wait for the whole process tree.
    subprocess.run(['pwsh','-NoProfile','-Command',
        "$u=Join-Path $env:LOCALAPPDATA 'Programs/Neverdark Gateway/Uninstall.exe'; "
        "$proc=Start-Process -FilePath $u -ArgumentList '/S' -PassThru -Wait; exit $proc.ExitCode"],
        check=True, timeout=90)
    for _ in range(120):
        if not target.exists():
            break
        time.sleep(.25)
    else:
        raise RuntimeError('Removal incomplete: '+str([x.name for x in target.iterdir()]))
    assert (profile/'data').is_dir()
    print('PASS uninstall retained application profile')


def start(version, existing=None):
    global app, base, context, api
    app = existing or subprocess.Popen([target/'Neverdark Gateway.exe'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(180):
        assert app.is_running() if existing else app.poll() is None
        time.sleep(.35)
        if not record.exists():
            continue
        try:
            info = json.loads(record.read_text(encoding='utf8'))
            port = int(info['port'])
            base = f'http://127.0.0.1:{port}'
            import urllib.request
            with urllib.request.urlopen(base+'/api/health', timeout=2) as response:
                health = json.load(response)
        except (OSError, ValueError):
            continue
        assert health['ok'] and health['version'] == version
        if version == current:
            assert health['pid'] == info['pid'] and health['instance'] == info['instance']
        break
    else:
        raise RuntimeError('Installed gateway failed to start')
    context = browser.new_context(base_url=base, service_workers='block')
    context.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base+'/') else route.abort())
    api = context.request
    print('PASS installed Electron launch and gateway health', version)


def move_fixture(source,destination):
    assert destination.parent == source.parent and not destination.exists()
    for attempt in range(60):
        try:
            source.rename(destination)
            return
        except PermissionError:
            if attempt==59:
                raise
            time.sleep(.5)


def stop():
    context.close()
    subprocess.run(['pwsh','-NoProfile','-Command',
        f'$p=Get-Process -Id {app.pid}; if (!$p.CloseMainWindow()) {{ exit 1 }}'], check=True)
    app.wait(timeout=35)
    # The Electron browser process can exit slightly before its helpers.
    time.sleep(2)
    assert not record.exists()
    print('PASS desktop shutdown and PID cleanup')


def request(path, body=None, method=None, key=None, expected=None):
    headers = {'Authorization':'Bearer '+key} if key else {'x-csrf-token':csrf}
    response = api.fetch(path, data=body, method=method or ('POST' if body is not None else 'GET'),
                         headers=headers, max_redirects=0, timeout=20000)
    if expected is not None:
        assert response.status == expected, (path, response.status, expected)
        return
    assert response.ok, (path, response.status)
    assert secret not in response.text()
    return response.json()


def login(fresh):
    global csrf
    assert api.get('/api/auth/session').json()['setupRequired'] == fresh
    auth = api.post('/api/auth/'+('setup' if fresh else 'login'), data=account)
    assert auth.ok, auth.status
    csrf = auth.json()['csrfToken']
    assert api.get('/api/auth/session').json()['authenticated']
    print('PASS administrator', 'setup' if fresh else 'login')


def seed():
    global key, provider, model
    progress = dict(step='complete', skipped=['provider','models','route','client','request'],
                    completedAt=int(time.time()*1000), dismissedAt=None)
    request('/api/system/settings', {'onboardingWizard':progress}, 'PATCH')
    provider = request('/api/providers', dict(name='fixture',kind='openai',apiKey=secret,
        baseUrl=f'http://127.0.0.1:{up.server_port}/v1'))['provider']['id']
    models = request('/api/providers/'+provider+'/models')['models']
    model = next(m['id'] for m in models if m['modelId']=='local-model')
    request('/api/models/'+model, dict(inputPrice=0,outputPrice=0), 'PATCH')
    request('/api/routes', dict(alias='local-route',strategy='priority',targets=[dict(providerId=provider,model='local-model')]))
    key = request('/api/clients',dict(name='Fixture Agent',provision=True,budgetUsd=1))['key']
    chat = dict(model='local-route',messages=[dict(role='user',content='hello')])
    assert request('/v1/chat/completions',chat,key=key)['choices'][0]['message']['content']=='fixture'
    print('PASS provider discovery, client provisioning, routing and chat')


def verify():
    assert request('/api/system/onboarding')['wizard']['completedAt']
    assert request('/api/requests')['requests']
    info = next(c for c in request('/api/clients')['clients'] if c['id']=='fixture-agent')
    assert info['key']['budgetUsd']==1 and info['usage']['requests']>=1
    chat = dict(model='local-route',messages=[dict(role='user',content='hello')])
    assert request('/v1/chat/completions',chat,key=key)['usage']['total_tokens']==3
    print('PASS settings, history, client key, budget, provider credential and route persisted')


def exercise():
    page = context.new_page()
    page.goto('/')
    expect(page.locator('main h1')).to_be_visible()
    page.goto('/settings')
    picker = page.locator('#ndg-language')
    catalog = json.loads(Path('web/src/i18n/catalog.json').read_text(encoding='utf8'))
    assert len(catalog)==44
    for code, bundle in catalog.items():
        picker.select_option(code)
        expect(page.locator('html')).to_have_attribute('lang',code)
        expect(page.locator('html')).to_have_attribute('dir','rtl' if code in ('ar','he','fa','ur') else 'ltr')
        expect(page.locator('main h1')).to_have_text(bundle['messages']['Settings'])
    picker.select_option('en')
    print('PASS installed dashboard and settings in Edge, 44 languages and direction')
    endpoint='/v1/gateway/agent/chat/completions'
    body=dict(model='local-route',messages=[dict(role='user',content='hello')])
    blocked=request('/api/clients',dict(name='Blocked client',provision=True,budgetUsd=0))['key']
    before=len(calls)
    request(endpoint,body,key=blocked,expected=402)
    request(endpoint,body,key='invalid',expected=401)
    request('/api/mcp',dict(name='Forbidden',url=f'http://127.0.0.1:{up.server_port}/mcp'),expected=400)
    assert len(calls)==before
    print('PASS zero budget, invalid credential and MCP loopback rejection')
    request('/api/models/'+model,dict(endpoints=['responses']),'PATCH')
    native=request('/api/clients',dict(name='Native fixture',provision=True,budgetUsd='unlimited'))['key']
    response=request('/v1/responses',dict(model='fixture/local-model',input='hello'),key=native)
    assert response['status']=='completed' and response['output'][0]['content'][0]['text']=='fixture'
    print('PASS native Responses against synthetic upstream')
    import http.client
    body['stream']=True
    stream=api.post(endpoint,data=body,headers={'Authorization':'Bearer '+key})
    assert stream.status==200, stream.status
    wire=stream.text()
    assert secret not in wire
    frames=[line[5:].strip() for line in wire.splitlines() if line.startswith('data:')]
    assert frames and frames[-1]=='[DONE]'
    events=[json.loads(frame) for frame in frames[:-1]]
    assert all('error' not in event for event in events)
    text=''.join(choice['delta'].get('content','') for event in events for choice in event['choices'])
    assert text=='fixture'
    assert events[-1]['usage']['total_tokens']==3
    print('PASS assembled SSE content, usage and terminal event')
    usage=next(c for c in request('/api/clients')['clients'] if c['id']=='fixture-agent')['usage']
    assert usage['promptTokens']>=4 and usage['completionTokens']>=2 and usage['costUsd']==0
    body['messages'][0]['content']='cancel'
    # Use a separate test key so an interrupted stream's hold never affects persistence checks.
    client=http.client.HTTPConnection('127.0.0.1',int(base.rsplit(':',1)[1]),timeout=10)
    client.request('POST',endpoint,json.dumps(body),{'Content-Type':'application/json','Authorization':'Bearer '+native})
    response=client.getresponse()
    assert response.status==200 and response.readline().startswith(b'data:')
    response.close()
    client.close()
    assert cancelled.wait(8)
    print('PASS stream, usage accounting and upstream cancellation')
    request('/api/system/settings',dict(requestsPerMinute=1),'PATCH')
    for _ in range(2):
        limited=api.get('/v1/gateway/agent',headers={'Authorization':'Bearer '+native})
    assert limited.status==429
    request('/api/system/settings',dict(requestsPerMinute=120),'PATCH')
    request('/api/clients/native-fixture',method='DELETE')
    request('/v1/gateway/agent',key=native,expected=401)
    print('PASS rate limit and revocation')


def private_feed():
    import shutil
    candidate = tmp / f'Neverdark-Gateway-Setup-{current}.exe'
    manifest = tmp / 'fixture-manifest.json'
    fixture = Path('server/test/fixtures/update-feed')
    class Feed(BaseHTTPRequestHandler):
        def do_GET(self):
            path = {'/manifest.json':manifest, '/candidate.exe':candidate}.get(self.path)
            if not path:
                return self.send_error(404)
            self.send_response(200)
            self.send_header('Content-Type','application/json' if path == manifest else 'application/octet-stream')
            self.send_header('Content-Length',str(path.stat().st_size))
            self.end_headers()
            with path.open('rb') as src:
                shutil.copyfileobj(src,self.wfile)
    feed = ThreadingHTTPServer(('127.0.0.1',0),Feed)
    import ssl
    cert, keyfile = tmp/'feed.crt', tmp/'feed.key'
    subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1',
                    '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1',
                    '-keyout',keyfile,'-out',cert],check=True,stderr=subprocess.DEVNULL)
    tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(cert,keyfile)
    feed.socket=tls.wrap_socket(feed.socket,server_side=True)
    os.environ['NODE_EXTRA_CA_CERTS']=str(cert)
    root = f'https://127.0.0.1:{feed.server_port}'
    digest = Path(str(candidate)+'.sha256').read_text().strip().lower()
    manifest.write_text(json.dumps(dict(manifestVersion=1,product='neverdark-gateway',version=current,
        platform='win32-x64', minimumVersion=baseline,downloadUrl=root+'/candidate.exe',
        size=candidate.stat().st_size,sha256=digest,notes=None,releasedAt=None)),encoding='utf8')
    subprocess.run(['node','--import','tsx','scripts/update-sign.mjs','--manifest',manifest,
                    '--key',fixture/'test-signing-key.pem'],check=True)
    threading.Thread(target=feed.serve_forever,daemon=True).start()
    os.environ.update(NDG_UPDATE_PUBLIC_KEY=(fixture/'test-public-key.txt').read_text().strip(),
        NDG_UPDATE_ALLOW_TEST_FEED='1', NDG_UPDATE_FEED_URL=root+'/manifest.json')
    return feed, dict(version=current,sha256=digest)


def apply_private_update(offer):
    import psutil, win32gui, win32process
    endpoint = '/api/system/updates'
    check = request(endpoint+'/check',{})['update']
    assert check['state']=='available', (check['state'],check.get('error'))
    assert all(check['available'][k]==v for k,v in offer.items())
    request(endpoint+'/download',offer)
    for _ in range(120):
        state = request(endpoint)['update']['state']
        if state not in ('downloading', 'verifying'):
            break
        time.sleep(.5)
    assert state=='downloaded',state
    print('PASS signed discovery, private download and checksum')
    request(endpoint+'/install',offer)
    app.wait(timeout=40)
    context.close()
    # Advance only this fixture's downloaded NSIS wizard in the disposable VM.
    for _ in range(240):
        time.sleep(1)
        if record.exists():
            break
        def advance(hwnd, unused):
            if not win32gui.IsWindowVisible(hwnd) or win32gui.GetClassName(hwnd)!='#32770':
                return
            pid = win32process.GetWindowThreadProcessId(hwnd)[1]
            try:
                path = Path(psutil.Process(pid).exe())
                if path.parent != profile/'data/updates' or path.suffix.lower()!='.exe':
                    return
                button = win32gui.GetDlgItem(hwnd,1)
                if button and win32gui.IsWindowEnabled(button) and win32gui.IsWindowVisible(button):
                    win32gui.PostMessage(button,0xF5,0,0)
            except (psutil.Error,win32gui.error):
                return
        win32gui.EnumWindows(advance,None)
    assert record.exists(), 'Installer did not restart Gateway'
    parent = psutil.Process(json.loads(record.read_text())['pid']).parent()
    assert Path(parent.exe())==target/'Neverdark Gateway.exe'
    start(current, parent)
    login(False)
    assert request(endpoint)['update']['confirmed']['version']==current
    verify()
    print('PASS installer handoff, automatic restart, version confirmation and preserved profile')
    stop()


if __name__=='__main__':
    if sys.argv[1]=='upgrade':
        # Quarantine any leftovers from the fresh test for the lifetime of this VM.
        for folder in (profile,target):
            if folder.exists():
                move_fixture(folder,folder.with_name('ndg-fresh-'+secrets.token_hex(8)))
    assert not target.exists() and not profile.exists()
    upgrade=sys.argv[1]=='upgrade'
    previous='0.2.2' if upgrade else current
    up=ThreadingHTTPServer(('127.0.0.1',0),Provider)
    threading.Thread(target=up.serve_forever,daemon=True).start()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='msedge',headless=True)
        if sys.argv[1]=='signed':
            install(baseline)
            feed,offer=private_feed()
            start(baseline)
            login(True)
            seed()
            apply_private_update(offer)
            feed.shutdown()
            feed.server_close()
            remove()
            browser.close()
            sys.exit(0)
        install(previous)
        start(previous)
        try:
            login(True)
            seed()
        finally:
            stop()
        if upgrade:
            install(current)
        start(current)
        login(False)
        try:
            verify()
            if not upgrade:
                exercise()
        finally:
            stop()
        remove()
        install(current)
        start(current)
        login(False)
        verify()
        stop()
        if not upgrade:
            # Simulate interruption between the two same-volume NSIS renames.
            backup=target.with_name(target.name+'.ndg-previous')
            assert not backup.exists() and not record.exists()
            move_fixture(target,backup)
            install(current)
            assert not backup.exists()
            start(current)
            login(False)
            verify()
            stop()
            print('PASS interrupted directory swap recovery')
        remove()
        browser.close()
    up.shutdown()
    up.server_close()
    print('PASS',sys.argv[1],'and reinstall')
