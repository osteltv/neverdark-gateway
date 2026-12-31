import { useEffect, useState } from 'react';
import { api, updateConfig, useApi } from '../api.ts';
import { compact, ms } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, Chip, Empty, Field, KV, PageHead, Panel, useAction } from '../ui/kit.tsx';
import { IconAlert, IconBolt, IconPlus, IconRoutes, IconTrash } from '../ui/icons.tsx';

type Draft = {
  name: string; targets: string; strategy: string; privacy: string; maxInputPerMTok: string; maxOutputPerMTok: string;
};

const EMPTY: Draft = { name: '', targets: '', strategy: 'priority', privacy: 'any', maxInputPerMTok: '', maxOutputPerMTok: '' };

export function Routes({ go }: { go: (path: string) => void }) {
  const { recent } = useStore();
  const config = useApi('config');
  const models = useApi('models', 60_000);
  const [selected, setSelected] = useState<string>('');
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [creating, setCreating] = useState(false);
  const save = useAction();
  const remove = useAction();

  const routes: Record<string, any> = config.data?.routes ?? {};
  const aliases: Record<string, string> = config.data?.aliases ?? {};
  const targets = (models.data ?? []).filter((m: any) => m.kind === 'model').map((m: any) => m.id);

  useEffect(() => {
    if (creating) return;
    const name = selected && routes[selected] ? selected : Object.keys(routes)[0] ?? '';
    setSelected(name);
    if (name && routes[name]) {
      const r = routes[name];
      setDraft({
        name,
        targets: (r.targets ?? []).join('\n'),
        strategy: r.strategy ?? 'priority',
        privacy: r.privacy ?? 'any',
        maxInputPerMTok: r.maxInputPerMTok ?? '',
        maxOutputPerMTok: r.maxOutputPerMTok ?? '',
      });
    }
  }, [config.data, selected, creating]);

  const startNew = () => {
    setCreating(true);
    setSelected('');
    setDraft(EMPTY);
  };

  const submit = () =>
    save.run(async () => {
      const name = draft.name.trim();
      const list = draft.targets.split(/[\n,]/).map((t) => t.trim()).filter(Boolean);
      if (!name || !list.length) throw new Error('A route needs a name and at least one provider/model target.');
      await updateConfig((c) => {
        const route: any = { targets: list };
        if (draft.strategy !== 'priority') route.strategy = draft.strategy;
        if (draft.privacy !== 'any') route.privacy = draft.privacy;
        if (draft.maxInputPerMTok) route.maxInputPerMTok = Number(draft.maxInputPerMTok);
        if (draft.maxOutputPerMTok) route.maxOutputPerMTok = Number(draft.maxOutputPerMTok);
        c.routes[name] = route;
      });
      setCreating(false);
      setSelected(name);
      await config.reload();
    }, 'Route saved');

  const destroy = () =>
    remove.run(async () => {
      await updateConfig((c) => {
        delete c.routes[draft.name];
      });
      setSelected('');
      setCreating(false);
      setDraft(EMPTY);
      await config.reload();
    }, 'Route deleted');

  return (
    <>
      <PageHead
        eyebrow="Routes"
        title="Routing policy"
        sub="A route turns one model name into an ordered list of real targets. A request naming a provider/model directly is never substituted."
        actions={<Button variant="primary" onClick={startNew}><IconPlus size={13} /> New route</Button>}
      />

      <div className="cols-2 route-cols">
        <Panel title="Routes" meta={`${Object.keys(routes).length}`}>
          {Object.keys(routes).length === 0 ? (
            <Empty icon={<IconRoutes size={18} />} title="No routes yet" body="Create one to give agents a stable model name backed by several providers." />
          ) : (
            <ul className="route-list">
              {Object.entries<any>(routes).map(([name, r]) => {
                const hits = (recent ?? []).filter((x: any) => x.requested_model === name).length;
                return (
                  <li key={name}>
                    <button className={`route-row${name === selected && !creating ? ' on' : ''}`} onClick={() => (setCreating(false), setSelected(name))}>
                      <span className="mono route-name">{name}</span>
                      <span className="route-targets mono dim">{(r.targets ?? []).join(' → ')}</span>
                      <span className="route-meta">
                        <Chip tone="neutral">{r.strategy ?? 'priority'}</Chip>
                        {hits > 0 && <span className="mono dim">{hits}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel
          title={creating ? 'New route' : selected ? `Edit “${selected}”` : 'Route editor'}
          meta={creating ? 'not saved yet' : undefined}
          actions={!creating && selected ? <Button size="sm" variant="danger" busy={remove.busy} onClick={destroy}><IconTrash size={12} /> Delete</Button> : undefined}
          pad
        >
          {!creating && !selected ? (
            <Empty title="Nothing selected" body="Choose a route on the left, or create a new one." />
          ) : (
            <div className="form-grid">
              <Field label="Route name" hint="The model name clients send. No slashes.">
                <input className="input mono" value={draft.name} disabled={!creating} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="smart" />
              </Field>
              <Field label="Targets" hint="One provider/model per line, in preference order.">
                <textarea className="input mono" rows={4} value={draft.targets} onChange={(e) => setDraft({ ...draft, targets: e.target.value })} placeholder={'ollama/llama3.2\nopenai/gpt-4o-mini'} />
              </Field>
              {targets.length > 0 && (
                <div className="target-hints">
                  {targets.slice(0, 12).map((t: string) => (
                    <button key={t} className="chip neutral" onClick={() => setDraft({ ...draft, targets: `${draft.targets}${draft.targets && !draft.targets.endsWith('\n') ? '\n' : ''}${t}` })}>
                      {t}
                    </button>
                  ))}
                </div>
              )}
              <div className="form-row">
                <Field label="Strategy">
                  <select className="input" value={draft.strategy} onChange={(e) => setDraft({ ...draft, strategy: e.target.value })}>
                    <option value="priority">priority — first healthy target</option>
                    <option value="cheapest">cheapest — lowest known price</option>
                    <option value="fastest">fastest — lowest observed latency</option>
                    <option value="round-robin">round-robin — spread the load</option>
                  </select>
                </Field>
                <Field label="Privacy">
                  <select className="input" value={draft.privacy} onChange={(e) => setDraft({ ...draft, privacy: e.target.value })}>
                    <option value="any">any provider</option>
                    <option value="local-only">local-only</option>
                  </select>
                </Field>
              </div>
              <div className="form-row">
                <Field label="Max input $/Mtok" hint="Rejects targets above this price.">
                  <input className="input mono" value={draft.maxInputPerMTok} onChange={(e) => setDraft({ ...draft, maxInputPerMTok: e.target.value })} placeholder="unlimited" />
                </Field>
                <Field label="Max output $/Mtok">
                  <input className="input mono" value={draft.maxOutputPerMTok} onChange={(e) => setDraft({ ...draft, maxOutputPerMTok: e.target.value })} placeholder="unlimited" />
                </Field>
              </div>
              <div className="form-actions">
                <Button variant="primary" busy={save.busy} onClick={submit}>Save route</Button>
                {creating && <Button onClick={() => (setCreating(false), setDraft(EMPTY))}>Cancel</Button>}
                {save.error && <span className="form-error">{save.error}</span>}
              </div>
            </div>
          )}
        </Panel>
      </div>

      <Resolver />

      <Aliases aliases={aliases} routes={routes} onSaved={() => void config.reload()} />

      {Object.keys(routes).length === 0 && (
        <p className="muted small">Tip: with no routes, clients can still call a provider/model directly. Routes add fallback, strategy and price limits.</p>
      )}
    </>
  );
}

function Aliases({ aliases, routes, onSaved }: { aliases: Record<string, string>; routes: Record<string, any>; onSaved: () => void }) {
  const [pattern, setPattern] = useState('');
  const [target, setTarget] = useState('');
  const action = useAction();
  const options = Object.keys(routes);

  const add = () =>
    action.run(async () => {
      if (!pattern.trim() || !target.trim()) throw new Error('A pattern and a target are required.');
      await updateConfig((c) => {
        c.aliases[pattern.trim()] = target.trim();
      });
      setPattern('');
      setTarget('');
      onSaved();
    }, 'Alias saved');

  const drop = (key: string) =>
    action.run(async () => {
      await updateConfig((c) => {
        delete c.aliases[key];
      });
      onSaved();
    }, 'Alias removed');

  return (
    <Panel title="Aliases" meta={`${Object.keys(aliases).length}`} pad>
      <p className="muted small">Map a client model name onto a route or a provider/model. A trailing * matches any suffix.</p>
      {Object.keys(aliases).length > 0 && (
        <ul className="alias-list">
          {Object.entries(aliases).map(([k, v]) => (
            <li key={k}>
              <span className="mono">{k}</span>
              <span className="dim">→</span>
              <span className="mono dim">{v}</span>
              <button className="icon-btn" aria-label={`Remove ${k}`} onClick={() => drop(k)}><IconTrash size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="inline-form">
        <input className="input mono" placeholder="claude-*" value={pattern} onChange={(e) => setPattern(e.target.value)} />
        <span className="dim">→</span>
        <input className="input mono" placeholder={options[0] ?? 'route or provider/model'} value={target} onChange={(e) => setTarget(e.target.value)} />
        <Button size="sm" busy={action.busy} onClick={add}>Add alias</Button>
      </div>
    </Panel>
  );
}

function Resolver() {
  const [model, setModel] = useState('');
  const [tools, setTools] = useState(false);
  const [localOnly, setLocalOnly] = useState(false);
  const [estimate, setEstimate] = useState('');
  const [result, setResult] = useState<any>();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (!model.trim()) return;
    setBusy(true);
    try {
      const q = new URLSearchParams({ model: model.trim() });
      if (tools) q.set('tools', '1');
      if (localOnly) q.set('localOnly', '1');
      if (estimate) q.set('tokens', estimate);
      setResult(await api(`resolve?${q}`));
    } catch (e: any) {
      setResult({ ok: false, error: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Resolve a model name"
      meta="what the gateway would do right now"
      actions={<Button size="sm" variant="primary" busy={busy} onClick={run}><IconBolt size={12} /> Resolve</Button>}
      pad
    >
      <p className="muted small">This runs the real routing decision — including health, budget and privacy checks — without sending a request to a provider.</p>
      <div className="inline-form">
        <input
          className="input mono grow"
          placeholder="smart · claude-* · ollama/llama3.2"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && run()}
        />
        <label className="check"><input type="checkbox" checked={tools} onChange={(e) => setTools(e.target.checked)} /> needs tools</label>
        <label className="check"><input type="checkbox" checked={localOnly} onChange={(e) => setLocalOnly(e.target.checked)} /> local-only</label>
        <input className="input mono tokens" placeholder="est. tokens" value={estimate} onChange={(e) => setEstimate(e.target.value)} />
      </div>

      {result && (
        <div className="resolve-result">
          {!result.ok ? (
            <div className="banner bad"><IconAlert size={13} /> {result.error}</div>
          ) : (
            <>
              <div className="resolve-head">
                <Chip tone={result.route ? 'ember' : 'neutral'}>{result.route ? 'route' : 'direct selection'}</Chip>
                <span className="dim small">{result.candidates.length} eligible target{result.candidates.length === 1 ? '' : 's'} · {result.rejected.length} rejected</span>
              </div>
              <ol className="resolve-list">
                {result.candidates.map((c: any, i: number) => (
                  <li key={c.ref} className={i === 0 ? 'first' : ''}>
                    <span className="resolve-index">{i + 1}</span>
                    <span className="mono">{c.ref}</span>
                    <span className="chips">
                      {c.local && <Chip tone="ok">local</Chip>}
                      {c.latencyMs != null && <Chip tone="neutral">{ms(c.latencyMs)}</Chip>}
                      {c.info?.pricing ? <Chip tone="neutral">${c.info.pricing.inputPerMTok}/${c.info.pricing.outputPerMTok} per Mtok</Chip> : !c.local ? <Chip tone="warn">price unknown</Chip> : null}
                      {c.info?.contextWindow && <Chip tone="neutral">{compact(c.info.contextWindow)} ctx</Chip>}
                      {c.info?.capabilities?.tools === false && <Chip tone="warn">no tools</Chip>}
                    </span>
                  </li>
                ))}
              </ol>
              {result.rejected.length > 0 && (
                <ul className="reject-list">
                  {result.rejected.map((r: string) => <li key={r}>{r}</li>)}
                </ul>
              )}
            </>
          )}
        </div>
      )}
      {!result && <div className="resolve-hint"><KV items={[['Try', <span className="mono">a route name, an alias, or provider/model</span>], ['Effect', 'reads configuration, discovered models and breaker state']]} /></div>}
    </Panel>
  );
}
