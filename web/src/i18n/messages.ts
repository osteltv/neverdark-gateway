import catalog from './catalog.json';

export type Locale = keyof typeof catalog;
export type Message = keyof typeof catalog.en.messages;
export function translate(locale: Locale, key: Message) {
  const value = catalog[locale].messages[key];
  return value?.trim() ? value : catalog.en.messages[key];
}

export function countRequests(locale: Locale, count: number) {
  const forms: Record<string,string> = catalog[locale].requests;
  const category = new Intl.PluralRules(locale).select(count);
  return (forms[category] || forms.other).replace('{count}', new Intl.NumberFormat(locale).format(count));
}

type DisplayUnit = 'millisecond'|'second'|'minute'|'hour'|'day'|'byte'|'kilobyte'|'megabyte'|'gigabyte';
export function measure(locale:Locale, value:number, unit:DisplayUnit, digits=0) {
  return new Intl.NumberFormat(locale,{style:'unit',unit,unitDisplay:'short',
    minimumFractionDigits:digits,maximumFractionDigits:digits}).format(value);
}
