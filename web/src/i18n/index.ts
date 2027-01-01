import catalog from './catalog.json';

import { translate, countRequests, type Locale, type Message } from './messages.ts';
export type { Locale, Message } from './messages.ts';
export const languages = Object.entries(catalog).map(([code, { name }]) => ({code,name}));
const preference = 'ndg-language';

function supported(value: unknown): value is Locale {
  return typeof value === 'string' && Object.hasOwn(catalog, value);
}

function readLocale(): Locale {
  try {
    // A desktop restart can move the loopback server to another port.
    const saved = document.cookie.split('; ').find(c => c.startsWith(preference+'='))?.split('=')[1];
    if (supported(saved)) return saved;
    const local = localStorage.getItem(preference);
    if (supported(local)) return local;
  } catch { /* Storage may be disabled. */ }
  return 'en';
}

export let locale = readLocale();
function apply() {
  document.documentElement.lang = locale;
  document.documentElement.dir = ['ar','he','fa','ur'].includes(locale) ? 'rtl' : 'ltr';
}
apply();

export function setLanguage(code: string) {
  if (!supported(code)) return;
  locale = code;
  try { localStorage.setItem(preference, code); } catch { /* session only */ }
  try { document.cookie = preference+'='+code+'; Path=/; SameSite=Strict; Max-Age=34560000'; } catch { /* local storage */ }
  apply();
  window.dispatchEvent(new Event('ndg-language'));
}

export function t(key: Message) {
  return translate(locale,key);
}

export function label(text: string) {
  if (locale === 'en') return text;
  const aliases: Record<string,Message> = {'Gateway overview':'Overview','Request log':'Requests','Model routes':'Routes'};
  if (Object.hasOwn(aliases,text)) return t(aliases[text]);
  return Object.hasOwn(catalog.en.messages,text) ? t(text as Message) : text;
}

export function requestCount(count: number) {
  return countRequests(locale,count);
}

export function metric(key:Message, count:number) {
  return t(key)+' · '+new Intl.NumberFormat(locale).format(count);
}

// The browser's native confirm dialog cannot render <bdi>. Keep an untrusted
// display name on its own isolated line, outside the translated warning.
export function dialogText(action:Message, name:string, warning?:Message, subject?:Message) {
  const safe=name.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g,
    c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  return [subject && t(subject),t(action),'\u2068'+safe+'\u2069',warning && t(warning)].filter(Boolean).join('\n');
}
