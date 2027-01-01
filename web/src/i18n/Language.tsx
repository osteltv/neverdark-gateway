import { languages, locale, setLanguage, t } from './index.ts';

export function Language() {
  return <label className="block text-sm">
    {t('Language')}
    <select id="ndg-language" value={locale} onChange={e => setLanguage(e.target.value)}
      className="mt-2 block w-full max-w-sm rounded-lg border border-line bg-panel px-3 py-2 text-ink">
      {languages.map(({ code, name }) => <option lang={code} dir="auto" key={code} value={code}>{name}</option>)}
    </select>
  </label>;
}
