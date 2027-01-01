import { expect, it } from 'vitest';
import menus from '../../desktop/src/menu.json';
import catalog from '../../web/src/i18n/catalog.json';
import { translate, countRequests } from '../../web/src/i18n/messages.ts';

it('has complete shared message sets and native names for all requested locales', () => {
  expect(Object.keys(catalog)).toHaveLength(44);
  expect(Object.keys(menus).sort()).toEqual(Object.keys(catalog).sort());
  for (const menu of Object.values(menus)) {
    expect(Object.keys(menu).sort()).toEqual(Object.keys(menus.en).sort());
    expect(Object.values(menu).every(value => value.trim())).toBe(true);
  }
  for (const resource of Object.values(catalog)) {
    expect(resource.name.trim()).toBeTruthy();
    expect(Object.keys(resource.messages).sort()).toEqual(Object.keys(catalog.en.messages).sort());
    expect(Object.values(resource.messages).every(value => value.trim())).toBe(true);
    expect(resource.requests.other).toContain('{count}');
  }
});

it('falls back to English when a localized message is missing', () => {
  const saved = catalog.yo.messages.Settings;
  try {
    catalog.yo.messages.Settings = '';
    expect(translate('yo','Settings')).toBe('Settings');
  } finally { catalog.yo.messages.Settings = saved; }
  expect(translate('yo','Settings')).toBe('Ètò');
});

it('selects plural forms and interpolates localized counts', () => {
  expect([1,2,5,21].map(n => countRequests('ru',n))).toEqual(['1 запрос','2 запроса','5 запросов','21 запрос']);
  expect(countRequests('ar',2)).toBe('طلبان');
  expect(countRequests('zh-Hant',15)).toBe('15 個請求');
});
