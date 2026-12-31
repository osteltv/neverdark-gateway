type Target = { providerId: string; model: string };
type State = { failures: number; openUntil: number; latency?: number; lastError?: string; lastOk?: number };

/** Per-model circuit breaker plus observed latency. */
export class Health {
  #states = new Map<string, State>();
  #settings: () => { failures: number; cooldownMs: number };

  constructor(settings: () => { failures: number; cooldownMs: number }) {
    this.#settings = settings;
  }

  #state(t: Target): State {
    const key = `${t.providerId}/${t.model}`;
    let s = this.#states.get(key);
    if (!s) this.#states.set(key, (s = { failures: 0, openUntil: 0 }));
    return s;
  }

  /** After the cooldown a request is let through again (half-open). */
  available(t: Target) {
    return this.#state(t).openUntil <= Date.now();
  }

  latency(t: Target) {
    return this.#state(t).latency;
  }

  ok(t: Target, latencyMs: number) {
    const s = this.#state(t);
    s.failures = 0;
    s.openUntil = 0;
    s.lastOk = Date.now();
    s.latency = s.latency === undefined ? latencyMs : s.latency * 0.7 + latencyMs * 0.3;
  }

  fail(t: Target, error: string) {
    const s = this.#state(t);
    const { failures, cooldownMs } = this.#settings();
    s.lastError = error;
    if (++s.failures >= failures) s.openUntil = Date.now() + cooldownMs;
  }

  snapshot() {
    const now = Date.now();
    // Models that were never contacted are left out: there is no health to report.
    return [...this.#states].filter(([, s]) => s.failures || s.lastOk).map(([model, s]) => ({
      model,
      circuit: s.openUntil > now ? 'open' : s.failures ? 'degraded' : 'closed',
      failures: s.failures,
      latencyMs: s.latency === undefined ? undefined : Math.round(s.latency),
      lastError: s.lastError,
      lastOk: s.lastOk,
    }));
  }
}
