# The Neverdark console

The desktop UI in `ui/`. It talks only to the local admin API (`/api/*`) with an admin token, so every number, badge and empty state comes from the running gateway.

## Information architecture

Three groups in the rail, each a real workspace rather than a settings page:

| Group | Workspace | Route | What it answers |
| --- | --- | --- | --- |
| Operate | Control | `/` | What is my gateway doing right now, and what needs me? |
| | Topology | `/topology` | How does traffic actually reach a provider? |
| | Traffic | `/traffic` | What happened to this request, and why? |
| | Routes | `/routes` | What will this model name resolve to? |
| Connect | Fleet | `/fleet` | Which providers and models can serve, with which credential? |
| | Agents | `/agents` | Which coding agents are wired to this gateway? |
| | Tools | `/tools` | Which MCP servers and tools are exposed, and what needs approval? |
| Govern | Policy | `/policy` | Who may call what, at whose cost, with what retention? |
| | System | `/system` | Is this installation healthy, and how is it configured? |

Cross-cutting surfaces:

- **Command palette** (`Ctrl/⌘ K`): navigation plus real actions (discover a provider's models, copy the endpoint, refresh). It is built from live state, so it never offers an action the gateway cannot perform.
- **Signal bar** (bottom): the newest recorded request and the gateway's privacy posture.
- **Attention queue** (Control): derived only from real state — configuration errors, providers without credentials, providers that never answered a discovery call, open circuit breakers, pending tool approvals.

## Design system

- Tokens live at the top of `ui/src/styles.css`: ink surfaces, hairline borders, one ember accent (`--ember`) for live/active/primary, mint for success, rose for failure.
- Type: Inter (variable) for interface, JetBrains Mono for identifiers, numbers and timestamps. Both are vendored in `ui/public/fonts` under the SIL Open Font License 1.1 (see the `LICENSE-*.txt` files there) so the desktop app needs no network.
- Shared primitives are in `ui/src/ui/kit.tsx` (panel, stat, chip, drawer, palette-grade buttons, toast, sparkline) and the icon set is inline SVG in `ui/src/ui/icons.tsx`. No icon fonts, no third-party brand marks.
- Layout: `app → rail | (topbar, content, signal bar)`. Breakpoints at 1180px (two-column pages stack) and 880px (rail becomes a horizontal strip, tables scroll inside their panel).

## Honesty rules the UI follows

- A value the gateway never observed renders as `Unknown`, never as zero: unpriced cost, missing token counts, unmeasured latency.
- Model catalogues come from the provider's own listing (`POST /api/providers/:id/discover`). Nothing is seeded, and an empty catalogue shows an empty state with the action that fills it.
- An agent is "connected" only when the wiring file exists; traffic is reported separately, because a written config file is not proof that the agent works.
- Actions surface the server's own error text; success toasts are only shown after the server accepted the change.

## The routing resolver

`GET /api/resolve?model=&tools=&localOnly=&tokens=` runs the same `plan()` the gateway uses for a real request and returns the eligible candidates in order plus every rejection with its reason (no credential, circuit open, budget spent, price unknown, privacy). The Routes page renders it as "Resolve a model name". It contacts no provider.
