import { Info, RefreshCw } from 'lucide-react';
import { Badge, Card, CardHeader } from '../ui.tsx';
import type { SystemInfo } from '../../lib/types.ts';

/**
 * What this build is, and what it does and does not implement.
 *
 * Version and updates live in their own card (`UpdateCard`), which reports the
 * installed version, the signed manifest and the real download and installation
 * stages. This card keeps the scope list honest.
 */
export function AboutCard({ info }: { info: SystemInfo | null }) {
  return (
    <Card>
      <CardHeader
        title="This build"
        subtitle="What the running build implements, and what it deliberately does not."
        action={
          <div className="flex items-center gap-2">
            <Badge tone="neutral">{info ? `v${info.version}` : '—'}</Badge>
            <RefreshCw className="h-4 w-4 text-slate-600" />
          </div>
        }
      />
      <div className="space-y-4 px-5 py-4">
        <p className="text-[12px] leading-relaxed text-slate-500">
          Updates are discovered, downloaded, verified and installed from inside the application — see the card above. Your data
          directory is never part of an installer: it is kept across an update and an uninstall, and the master key stays with it,
          because stored provider credentials cannot be decrypted without it.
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
              ['Implemented', 'Signed in-app updates: Ed25519 manifest, SHA-256 verification and the installer in the desktop application.'],
              ['Implemented', 'Opt-in native embeddings, streaming Responses, image generation, edits, variations, speech, transcription and translation for compatible models.'],
              ['Implemented', 'Administrator-confirmed MCP calls for supported schemas and text results.'],
              ['Implemented', 'Per-key request limits, scheduled backups and authenticated restore on restart.'],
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
