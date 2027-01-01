import { t } from '../../i18n/index.ts';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Gauge } from 'lucide-react';
import { Button, Card, CardHeader, Field, Input } from '../ui.tsx';
import type { SettingsLimits, SettingsValues } from '../../lib/types.ts';

export function LimitsCard({
  settings,
  limits,
  onSave,
}: {
  settings: SettingsValues;
  limits: SettingsLimits | null;
  onSave: (patch: Partial<SettingsValues>) => Promise<boolean>;
}) {
  const [budget, setBudget] = useState(String(settings.defaultKeyBudgetUsd));
  const [rpm, setRpm] = useState(String(settings.requestsPerMinute));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setRpm(String(settings.requestsPerMinute));
    setBudget(String(settings.defaultKeyBudgetUsd));
  }, [settings.defaultKeyBudgetUsd, settings.requestsPerMinute]);

  const dirty = Number(rpm) !== settings.requestsPerMinute || (budget.trim() === 'unlimited' ? 'unlimited' : Number(budget)) !== settings.defaultKeyBudgetUsd;

  const save = async () => {
    setSaving(true);
    // A failed save keeps the typed value: the page reports the error, the field
    // still reads as unsaved, and the operator can correct and retry it.
    await onSave({ requestsPerMinute: Number(rpm), defaultKeyBudgetUsd: (budget.trim() === 'unlimited' ? 'unlimited' : Number(budget)) });
    setSaving(false);
  };

  return (
    <Card>
      <CardHeader
        title={t('Usage and limits')}
        subtitle="Budgets are enforced per key. This is what a new key starts with."
        action={<Gauge className="h-4 w-4 text-slate-600" />}
      />
      <div className="space-y-3 px-5 py-4">
        <Field label="Requests per minute per key" hint="1–60,000. All gateway endpoints share the same limit per key. Counters reset at each minute boundary.">
          <Input type="number" min={1} max={60000} value={rpm} onChange={(event) => setRpm(event.target.value)} />
        </Field>
        <Field
          label="Default budget for a new key"
          hint={`USD. 0 blocks requests. Type unlimited for no limit.${limits ? ` Maximum ${limits.defaultKeyBudgetMaxUsd}.` : ''} A key with a budget refuses models whose price is unknown, so spend is never unmeasured.`}
        >
          <div className="flex gap-2">
            <Input
              type="text"
              min={0}
              step="0.01"
              value={budget}
              onChange={(event) => setBudget(event.target.value)}
              className="max-w-[140px]"
            />
            <span className="self-center text-[12.5px] text-slate-500">USD</span>
            <Button variant="secondary" onClick={() => void save()} loading={saving} disabled={!dirty}>
              {t('Save')}
            </Button>
          </div>
        </Field>
        <p className="text-[12px] leading-relaxed text-slate-500">
          Raise, reset or remove a budget on{' '}
          <Link to="/keys" className="text-slate-400 underline decoration-line underline-offset-2 hover:text-ember-400">
            {t('API keys')}
          </Link>
          . Spend per key is an estimate from editable list prices, not an invoice.
        </p>
      </div>
    </Card>
  );
}
