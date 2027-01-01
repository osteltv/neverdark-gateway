import { t } from '../../i18n/index.ts';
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
        title={t('Installed version')}
        subtitle="Neverdark Gateway"
        action={
          <div className="flex items-center gap-2">
            <Badge tone="neutral">{info ? `v${info.version}` : '—'}</Badge>
            <RefreshCw className="h-4 w-4 text-slate-600" />
          </div>
        }
      />
      <div className="space-y-4 px-5 py-4">
        <p className="text-[12px] leading-relaxed text-slate-500">
          {t('Updates preserve data and keys.')} {t('Provider keys are encrypted on this device.')} {t('Keep the master key to decrypt credentials. Restore requires both local files.')} <bdi>.db + .db.mac</bdi>
        </p>

        <div className="space-y-2 border-t border-line/70 pt-4">
          <div className="flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.1em] text-slate-500">
            <Info className="h-3.5 w-3.5" />
            {t('Integrations')} · {t('Usage and limits')}
          </div>
          <div className="grid gap-x-6 gap-y-2 text-[12px] leading-relaxed text-slate-500">
            {[
              ['API', 'OpenAI Chat Completions · Anthropic Messages · ' + t('Streaming')],
              [t('Providers'), 'OpenAI API · Google Gemini · ' + t('Provider models')],
              [t('Routing'), t('On failure, try the next target.')],
              [t('Version and updates'), 'Ed25519 · SHA-256 · Neverdark Gateway Desktop'],
              [t('Access control'), '/v1/responses · /v1/embeddings · /v1/images/generations · /v1/images/edits · /v1/images/variations · /v1/audio/speech · /v1/audio/transcriptions · /v1/audio/translations · ' + t('Enable only supported endpoints. No test is sent. Unlimited keys may incur charges.')],
              [t('MCP servers'), [t('Administrator'), t('Discover tools'), t('Run tool')].join(' · ')],
              [t('Backups'), t('Scheduled backups') + ' · ' + t('Restore on next start')],
              [t('Estimated spend'), t('Provider') + ' · ' + t('Tokens') + ' · ' + t('Discover models. Prices stay unknown until configured.')],
            ].map(([tag, text]) => (
              <div key={text} className="flex gap-2">
                <span className="mt-0.5 max-w-[40%] break-words text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  {tag}
                </span>
                <span className="min-w-0 break-words">{text}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}
