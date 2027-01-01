import { languages, locale, setLanguage, t } from './index.ts';

export function Language({ compact = false }: { compact?: boolean }) {
  return <label className={compact ? 'block max-w-full text-sm' : 'block space-y-2 text-sm'}>
    <span className={compact ? 'sr-only' : undefined}>{t('Language')}</span>
    <select id="ndg-language" value={locale} onChange={e => setLanguage(e.target.value)}
      className="block w-full max-w-sm rounded-lg border border-line bg-panel px-3 py-2 text-ink">
      {languages.map(({ code, name }) => <option lang={code} dir="auto" key={code} value={code}>{name}</option>)}
    </select>
  </label>;
}
