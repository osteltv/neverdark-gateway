'use strict';
const params = new URLSearchParams(location.search);
const language = params.get('language') || 'en';
document.documentElement.lang = language;
document.documentElement.dir = ['ar', 'he', 'fa', 'ur'].includes(language) ? 'rtl' : 'ltr';
document.querySelector('p').textContent = (params.get('label') || 'Starting') + '…';
