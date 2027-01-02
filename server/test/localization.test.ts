import { safeFeedback, failureKey } from '../../web/src/i18n/failures.ts';
import { ApiRequestError } from '../../web/src/lib/api-error.ts';
import ts from 'typescript';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import menus from '../../desktop/src/menu.json';
import catalog from '../../web/src/i18n/catalog.json';
import { translate, countRequests, measure, budgetHelp } from '../../web/src/i18n/messages.ts';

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
    catalog.yo.messages.Settings = '  ';
    expect(translate('yo','Settings')).toBe('Settings');
  } finally { catalog.yo.messages.Settings = saved; }
  expect(translate('yo','Settings')).toBe('Ètò');
});

it('selects plural forms and interpolates localized counts', () => {
  expect([1,2,5,21].map(n => countRequests('ru',n))).toEqual(['1 запрос','2 запроса','5 запросов','21 запрос']);
  expect(countRequests('ar',2)).toBe('طلبان');
  expect(countRequests('zh-Hant',15)).toBe('15 個請求');
});

it('flags unexpected English copies in shared and desktop translations', () => {
  // Technical loanwords and identical spellings allowed only in the listed locales.
  const shared: Record<string, string> = {
    "Routes": "fr nl",
    "Clients": "de fr nl",
    "Client": "de fr it nl ro",
    "Message": "fr",
    "Streaming": "da de fil it nl",
    "Input": "da fil ms",
    "Output": "da fil ms",
    "Configuration": "fr",
    "Budget": "fr de it nl sv da",
    "Alias": "cs da de es fr hr id it ms nb nl pl ro sv",
    "Description": "fr",
    "Notes": "fr",
    "General": "es ro",
    "Tokens": "af da es nl pt",
    "Error": "es fil",
    "System": "da de nb sv",
    "Status": "af da de id ms nb nl sv",
    "Name": "de",
    "Administrator": "da de hr id nb pl ro",
    "Routing": "da de",
    "optional": "de",
    "Password": "fil it",
    "Model": "af cs da hr id ms nl pl ro tr",
    "Parameters": "af nl",
    "Edit": "id",
    "Data": "af cs da id ig ms nb sv sw",
    "Filter": "id",
    "Stop": "af da",
    "Cost": "ro",
    "Send": "da nb",
    "Start": "da nb",
    "AI client": "fil",
    "Key": "fil",
    "API key": "fil",
    "Checklist": "fil",
    "File": "fil it",
    "Help": "nl"
  };
  const unexpected: string[] = [];
  for (const [locale, resource] of Object.entries(catalog)) {
    if (locale === 'en') continue;
    for (const messages of [resource.messages, menus[locale as keyof typeof menus]]) {
      for (const [key, value] of Object.entries(messages)) {
        if (value.trim() === key && !shared[key]?.split(' ').includes(locale)) unexpected.push(locale + '/' + key);
      }
    }
  }
  expect(unexpected).toEqual([]);
});

it('requires translated JSX for catalog labels and control descriptions', () => {
  const root = fileURLToPath(new URL('../../web/src/', import.meta.url));
  const raw: string[] = [];
  const remaining: Record<string,string[]> = {};
  for (const file of readdirSync(root, {recursive:true, encoding:'utf8'})) {
    if (!file.endsWith('.tsx')) continue;
    const source = ts.createSourceFile(file, readFileSync(join(root,file),'utf8'), ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node) {
      // Follow only the rendered arms of conditions, never their predicates or
      // technical values like href, input names, CSS class names or field IDs.
      let expr:ts.Node=node;
      while(expr.parent && (
        (ts.isConditionalExpression(expr.parent) && expr!==expr.parent.condition) ||
        ts.isParenthesizedExpression(expr.parent) ||
        (ts.isBinaryExpression(expr.parent) && (expr.parent.operatorToken.kind===ts.SyntaxKind.PlusToken ||
          (expr===expr.parent.right && [ts.SyntaxKind.AmpersandAmpersandToken,ts.SyntaxKind.QuestionQuestionToken,
            ts.SyntaxKind.BarBarToken].includes(expr.parent.operatorToken.kind))))
      )) expr=expr.parent;
      if (expr.parent && ts.isJsxExpression(expr.parent)) expr=expr.parent;
      const owner=expr.parent;
      const visible = ts.isJsxText(node) || (owner && (
        ts.isJsxElement(owner) || ts.isJsxFragment(owner) ||
        (ts.isJsxAttribute(owner) && ['label','placeholder','aria-label','aria-description','title','alt',
          'subtitle','hint','description','eyebrow'].includes(owner.name.getText(source)))));
      if (ts.isCallExpression(node) && /^(?:window\.)?(confirm|alert|prompt)$/.test(node.expression.getText(source))) {
        function guard(part:ts.Node) {
          if(ts.isCallExpression(part) && ['t','dialogText'].includes(part.expression.getText(source))) return;
          if((ts.isStringLiteralLike(part) || ts.isTemplateLiteralToken(part)) && /\p{L}/u.test(part.text))
            raw.push(file+' / dialog: '+part.text);
          ts.forEachChild(part,guard);
        }
        node.arguments.forEach(guard);
      }
      if (visible && (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))) {
        const literal=ts.isTemplateExpression(node)
          ? [node.head.text,...node.templateSpans.map(span=>span.literal.text)].join('{}') : node.text;
        const text=literal.trim().replace(/\s+/g,' ');
        if (Object.hasOwn(catalog.en.messages,text)) raw.push(file + ' / ' + text);
        else if (/\p{L}/u.test(text)) (remaining[file.replaceAll('\\','/')] ??= []).push(text);
      }
      ts.forEachChild(node,visit);
    }
    visit(source);
  }
  expect(raw).toEqual([]);
  // Don't let a snapshot refresh silently bless new prose in localized views.
  const technical = new Set([
    '· Neverdark Gateway…', 'npm run dev', 'Neverdark', 'Gateway', '(← → / Home)', '· Neverdark Gateway',
    'Windows ·', '· HttpOnly · CSRF', 'npm run admin:reset -w server',
    String.raw`&amp; ".\resources\payload\node.exe" ".\resources\payload\app\server\recover.mjs" --language`,
    "A–Z a–z 0–9 . _ &amp; + ( ) ' -", 'my-app', 'NEVERDARK_API_KEY', '· API · Authorization ·',
    '· Windows PowerShell · Codex CLI', 'CODEX_HOME/neverdark.config.toml', '· neverdark.config.toml ·',
    'GET /v1/gateway/capabilities', '· 24 B → SHA-256', '· 24 B → SHA-256 ·', 'ci-runner',
    'JSON', '· JSON ·', 'MCP', '· MCP Streamable HTTP · initialize → tools/list',
    'tools/list ·', '· tools/list', '· MCP', 'MCP Streamable HTTP · JSON-RPC · POST', 'MCP URL',
    'https://example.com/mcp', 'Authorization: Bearer', '/v1 ·', '(USD)', '\u2066unlimited\u2069',
    'p95 ·', '· μ', '→ /v1', 'API','/<model>','anthropic','OpenAI API','Anthropic Messages','Google Gemini',
    'https://api.openai.com/v1','https://api.anthropic.com','https://generativelanguage.googleapis.com',
    '· /v1/chat/completions','@cf/…','sk-…','· USD /','ID','ctx','USD /','USD / 1M','· API','/v1/','USD',
    'A–Z a–z 0–9 . : - _','fast','default','· Enter ↵','· Shift+Enter ↵',
    '· Ollama', '· LM Studio', 'http://127.0.0.1:11434/v1', 'http://127.0.0.1:1234/v1',
    'A–Z a–z 0–9 - _', 'openai', 'Anthropic', 'finish_reason ·', 'Neverdark Gateway',
    'v{}', '.db + .db.mac', 'http://localhost:8787', '/ min ·', 'SQLite ·', 'SQLite',
    '{} SQLite · {} WAL', '· NDG_DATA_DIR', '· SQLite', 'Ed25519 ·', '· Ed25519 ·',
    'v', 'SHA-256', '≥ v', '/s', '· SHA-256…', '· Neverdark Gateway Desktop →', '· Ed25519 + SHA-256 ·',
  ]);
  for (const file of Object.keys(remaining)) {
    expect((remaining[file] ?? []).filter(value => !technical.has(value)), file).toEqual([]);
  }
  // Temporary inventory of existing literals including product and protocol names.
  // Remove translated entries here. New UI copy belongs in the catalog.
  expect(Object.fromEntries(Object.entries(remaining).sort())).toMatchSnapshot();
});

it('localizes latency, uptime and transfer sizes across the catalog',()=>{
  for (const locale of Object.keys(catalog) as (keyof typeof catalog)[]) {
    for (const unit of ['millisecond','second','minute','hour','day','byte','kilobyte','megabyte','gigabyte'] as const)
      expect(measure(locale,1.25,unit,2)).toContain(new Intl.NumberFormat(locale).format(1.25));
  }
  expect(measure('de',1.5,'second',2)).toContain('1,50');
});

it('rejects duplicate JSON keys before imports can overwrite them',()=>{
  for (const file of ['../../web/src/i18n/catalog.json','../../desktop/src/menu.json']) {
    const raw=readFileSync(new URL(file,import.meta.url),'utf8');
    JSON.parse(raw);
    function check(node:ts.Node) {
      if(ts.isObjectLiteralExpression(node)){
        const keys=new Set<string>();
        for(const field of node.properties){
          if(!field.name || !ts.isStringLiteral(field.name)) throw new Error('Invalid JSON member');
          if(keys.has(field.name.text)) throw new Error(file+' duplicate '+field.name.text);
          keys.add(field.name.text);
        }
      }
      ts.forEachChild(node,check);
    }
    check(ts.parseJsonText(file,raw));
  }
});

it('preserves interpolation tokens and well-formed plural messages',()=>{
  const tokens=(s:string)=>(s.match(/\{[\w.-]+\}/g)??[]).sort().join('|');
  // These forms spell out the count in the target language.
  const spelled=new Set(['ar.zero','ar.one','ar.two','he.one','he.two','zu.one','xh.one']);
  for (const code of Object.keys(catalog) as (keyof typeof catalog)[]) {
    for(const [set,english] of [[catalog[code].messages,catalog.en.messages],[menus[code],menus.en]] as const){
      for(const [key,value] of Object.entries(set)){
        if(!value.trim() || /[\u0000\ufffd]/.test(value) || tokens(value)!==tokens((english as Record<string,string>)[key]))
          throw new Error(code+' invalid translation '+key);
      }
    }
    for(const [form,value] of Object.entries(catalog[code].requests)){
      expect(['zero','one','two','few','many','other']).toContain(form);
      expect(value.trim()).toBeTruthy();
      expect(tokens(value)).toBe(spelled.has(code+'.'+form)?'':'{count}');
    }
  }
});

it('retains the literal budget token and zero rule in every locale',()=>{
  for(const code of Object.keys(catalog) as (keyof typeof catalog)[]){
    const rule=budgetHelp(code,false);
    expect(rule).toContain('0');
    expect(rule).toContain('\u2066unlimited\u2069');
    expect(rule).not.toContain('{keyword}');
    expect(budgetHelp(code,true)).toBe(catalog[code].messages['Leave blank for the default.']+' '+rule);
  }
});

it('renders only localized validation guidance and safe status codes across languages', () => {
  expect(failureKey(402, 'unknown_cost_bound')).not.toBe('Budget reached');
  expect(failureKey(402, 'budget_exceeded')).toBe('Budget reached');
  for (const code of Object.keys(catalog) as Array<keyof typeof catalog>) {
    const t = (key: keyof typeof catalog.en.messages) => translate(code, key);
    expect(safeFeedback(new ApiRequestError('An alias named private-value', 409), t)).toBe(t('Alias already in use.'));
    expect(safeFeedback(new ApiRequestError('private-value', 504), t)).toBe(t('Timed out') + ' · HTTP 504');
    expect(safeFeedback(new Error('private-value'), t)).toBe('');
  }
});
