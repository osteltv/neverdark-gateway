// Run with Node after editing the shared installer messages.
const fs = require('node:fs');
const path = require('node:path');
const catalog = require('../../web/src/i18n/catalog.json');
const keys = ["Start","Desktop shortcut","Check disk space and write permissions.","Choose an empty folder.","Restore the previous folder if missing.","Delete all saved data, including keys and history? Choose No to keep it.","Close","Notes","Error"];
const names = ['Start','Shortcut','Disk','Empty','Restore','Delete','Close','Notes','Error'];
const lines = ['; Generated from web/src/i18n/catalog.json by generate-messages.cjs'];
for (const name of names) lines.push('Var nd' + name);
lines.push('!macro NativeWizardLanguages');
for (const language of 'Russian French Spanish Portuguese German Italian Dutch Polish Ukrainian Turkish Arabic Hebrew Hindi Bengali Urdu SimpChinese TradChinese Japanese Korean Indonesian Malay Swahili Vietnamese Afrikaans Farsi Thai Greek Romanian Czech Swedish Danish Finnish Norwegian Serbian Croatian Hungarian Filipino'.split(' ')) {
  lines.push('!if /FileExists "${NSISDIR}/Contrib/Language files/' + language + '.nlf"',
    '  !insertmacro MUI_LANGUAGE "' + language + '"', '!endif');
}
lines.push('!macroend', '!macro SelectMessages',
  "  System::Call 'kernel32::GetUserDefaultUILanguage() i.r0'",
  "  System::Call 'kernel32::LCIDToLocaleName(i r0, w .r1, i 85, i 0) i.r2'",
  '  StrCpy $0 $1 2', '  ${If} $0 == "zh"', '    StrCpy $0 $1 5',
  '    ${If} $0 == "zh-TW"', '    ${OrIf} $0 == "zh-HK"', '    ${OrIf} $0 == "zh-MO"',
  '      StrCpy $0 "zh-Hant"', '    ${Else}', '      StrCpy $0 "zh-Hans"', '    ${EndIf}',
  '  ${ElseIf} $0 == "fi"', '    StrCpy $2 $1 3', '    ${If} $2 == "fil"', '      StrCpy $0 "fil"', '    ${EndIf}', '  ${EndIf}');
function emit(code) {
  keys.forEach((key,i) => {
    const value = catalog[code].messages[key];
    if (!value || /["$\r\n]/.test(value)) throw Error(code + ' ' + key);
    lines.push('    StrCpy $nd' + names[i] + ' "' + value + '"');
  });
}
emit('en');
for (const code of Object.keys(catalog).filter(code => code !== 'en')) {
  lines.push('  ${If} $0 == "' + code + '"');
  emit(code);
  lines.push('  ${EndIf}');
}
lines.push('!macroend', '');
const file = path.join(__dirname, 'messages.nsh');
const content = '\uFEFF' + lines.join('\n');
if (process.argv.includes('--check')) {
  if (fs.readFileSync(file,'utf8').replaceAll('\r\n','\n') !== content) throw Error('Regenerate installer messages');
} else fs.writeFileSync(file, content);
