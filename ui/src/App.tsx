import { useEffect, useState } from 'react';
import { api, setToken, token, useApi } from './api.ts';
import { Approvals } from './Approvals.tsx';
import { SignIn } from './SignIn.tsx';
import { Activity } from './pages/Activity.tsx';
import { Agents } from './pages/Agents.tsx';
import { Diagnostics } from './pages/Diagnostics.tsx';
import { Models } from './pages/Models.tsx';
import { Overview } from './pages/Overview.tsx';
import { Providers } from './pages/Providers.tsx';
import { Routing } from './pages/Routing.tsx';
import { Security } from './pages/Security.tsx';
import { Tools } from './pages/Tools.tsx';
import { Usage } from './pages/Usage.tsx';

const PAGES = {
  overview: ['Overview', Overview],
  providers: ['Providers', Providers],
  models: ['Models', Models],
  routing: ['Routing', Routing],
  agents: ['Agents', Agents],
  tools: ['MCP & tools', Tools],
  activity: ['Activity', Activity],
  usage: ['Usage & cost', Usage],
  security: ['Security', Security],
  diagnostics: ['Diagnostics', Diagnostics],
} as const;

type PageId = keyof typeof PAGES;
const current = (): PageId => {
  const id = location.hash.slice(2);
  return id in PAGES ? (id as PageId) : 'overview';
};

let redeeming: Promise<void> | undefined;
/** A `#code=` link signs in once, then is removed from the address bar. */
function redeemCode() {
  const code = /^#code=(.+)$/.exec(location.hash)?.[1];
  if (code) {
    history.replaceState(null, '', location.pathname);
    redeeming = api<{ token: string }>('session', 'POST', { code }).then((r) => setToken(r.token), () => {});
  }
  return redeeming ?? Promise.resolve();
}

export function App() {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [page, setPage] = useState(current);

  useEffect(() => {
    void redeemCode().then(() => {
      setSignedIn(!!token());
      setReady(true);
    });
    const onHash = () => (/^#code=/.test(location.hash) ? void redeemCode().then(() => setSignedIn(!!token())) : setPage(current()));
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  if (!ready) return null;
  if (!signedIn) return <SignIn onSignedIn={() => setSignedIn(true)} />;
  return <Shell page={page} signOut={() => (setToken(''), setSignedIn(false))} />;
}

function Shell({ page, signOut }: { page: PageId; signOut: () => void }) {
  const status = useApi('status', 5000);
  const Current = PAGES[page][1];
  return (
    <div className="shell">
      <nav aria-label="Main">
        <div className="brand">Neverdark Gateway</div>
        {Object.entries(PAGES).map(([id, [label]]) => (
          <a key={id} href={`#/${id}`} aria-current={id === page ? 'page' : undefined}>{label}</a>
        ))}
        <div className="nav-foot">
          <span className={status.error ? 'dot bad' : status.data ? 'dot good' : 'dot'} />
          <span>{status.error ? 'Not reachable' : status.data ? `Running · v${status.data.version}` : 'Connecting…'}</span>
          <button className="link" onClick={signOut}>Sign out</button>
        </div>
      </nav>
      <main>
        {status.data?.configError && <p className="error">The config file has an error; the last valid settings are in use. {status.data.configError}</p>}
        <Approvals />
        <Current />
      </main>
    </div>
  );
}
