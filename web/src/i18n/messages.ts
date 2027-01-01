import catalog from './catalog.json';

export type Locale = keyof typeof catalog;
export type Message = keyof typeof catalog.en.messages;
export function translate(locale: Locale, key: Message) {
  return catalog[locale].messages[key] || catalog.en.messages[key];
}

export function countRequests(locale: Locale, count: number) {
  const forms: Record<string,string> = catalog[locale].requests;
  const category = new Intl.PluralRules(locale).select(count);
  return (forms[category] || forms.other).replace('{count}', new Intl.NumberFormat(locale).format(count));
}
