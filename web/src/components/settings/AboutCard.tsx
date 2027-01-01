import { Info, RefreshCw } from 'lucide-react';
import { Badge, Card, CardHeader } from '../ui.tsx';
import type { SystemInfo } from '../../lib/types.ts';

/**
 * Version, updates and scope.
 *
 * The update mechanism is stated honestly: this build has no updater and no
 * release channel, so there is no "check for updates" control to press. What an
 * operator actually does to update is written down instead.
 */
export function AboutCard({ info }: { info: SystemInfo | null }) {
  return (
    <Card>
      <CardHeader
        title="Version and updates"
        subtitle="What this build is, and how to move to another one."
        action={
          <div className="flex items-center gap-2">
            <Badge tone="neutral">{info ? `v${info.version}` : '—'}</Badge>
            <RefreshCw className="h-4 w-4 text-slate-600" />
          </div>
        }
      />
      <div className="space-y-4 px-5 py-4">
        <p className="text-[12px] leading-relaxed text-slate-500">
          This build does not check for updates: there is no release channel or updater in the application. To move to a newer
          build, install a newer package or pull the branch and rebuild. Your data directory is kept — back it up first, and keep
          the master key with it, or stored provider credentials cannot be decrypted.
        </p>

        <div className="space-y-2 border-t border-line/70 pt-4">
          <div className="flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.1em] text-slate-500">
            <Info className="h-3.5 w-3.5" />
            Scope and known limits
          </div>
          <div className="grid gap-x-6 gap-y-2 text-[12px] leading-relaxed text-slate-500">
            {[
              ['Implemented', 'OpenAI Chat Completions and Anthropic Messages ingress, including streaming and tool calls.'],
              ['Implemented', 'Anthropic, Google Gemini and any OpenAI-compatible upstream, with model discovery and failover.'],
              ['Implemented', 'Circuit breaking, budget enforcement, per-request audit trail and MCP tool discovery.'],
              ['Not implemented', 'OpenAI Responses API, embeddings, image and audio endpoints are not proxied.'],
              ['Not implemented', 'MCP tool invocation — the gateway discovers capabilities but does not execute tools.'],
              ['Not implemented', 'Request rate limiting, scheduled backups and in-app restore.'],
              ['Cost estimates', 'Token counts come from the provider. Prices are editable list-price references, not invoices.'],
            ].map(([tag, text]) => (
              <div key={text} className="flex gap-2">
                <span
                  className={
                    tag === 'Implemented'
                      ? 'mt-0.5 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-mint-400'
                      : tag === 'Not implemented'
                        ? 'mt-0.5 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-amber-400'
                        : 'mt-0.5 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-slate-500'
                  }
                >
                  {tag}
                </span>
                <span>{text}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}
