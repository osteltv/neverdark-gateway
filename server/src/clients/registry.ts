/**
 * Known clients that can talk to this gateway.
 *
 * A client entry is a first-class integration, not a documentation snippet. It
 * carries an honest verification status, the configuration the client needs, and
 * — once provisioned — its own gateway key, so requests can be attributed to the
 * client that made them and budgets can be set per client.
 *
 * The registry is client-neutral by construction: nothing in the gateway's
 * request path knows about a specific client, and no entry is treated as more
 * than another. Jael is listed like every other coding agent and is still
 * `unverified`: it is in development and has never been run against this
 * gateway.
 *
 * `status` states how far the integration has actually been verified:
 *   - `tested`     exercised end to end by this repository's automated tests
 *   - `documented` configuration taken from the client's own documentation; not run here
 *   - `unverified` declared, but no verified configuration exists yet
 *   - `contract`   a client the operator registered themselves. The gateway's own
 *                  endpoints are documented and tested; nothing is claimed about
 *                  that particular application.
 *
 * Configuration bodies never contain a credential. They name the environment
 * variable the operator keeps the issued key in (`NEVERDARK_API_KEY`), and a
 * model name is only printed when this gateway can actually resolve one: a real
 * route alias or a real `provider/model`. With nothing to resolve, the body is
 * withheld and the entry says to create a route first.
 */
export type ClientStatus = 'tested' | 'documented' | 'unverified' | 'contract';

export type ClientCategory = 'coding-agent' | 'sdk' | 'editor' | 'custom';

export interface ClientDefinition {
  id: string;
  name: string;
  category: ClientCategory;
  status: ClientStatus;
  summary: string;
  /** How the client reaches the gateway, when that is known. */
  connect: string | null;
  filename: string;
  responseModels?: string[];
  language: string;
  /** Configuration the operator pastes into the client. `null` when none can be given yet. */
  body: string | null;
  notes: string | null;
}

export interface RegistryOptions {
  /**
   * A model name this gateway can actually resolve — a route alias or a
   * `provider/model` pair. `null` when the instance has neither, in which case
   * examples that need a model are withheld instead of naming one that does not
   * exist.
   */
  responseModels?: string[];
  exampleModel?: string | null;
}

const NO_MODEL_NOTE =
  'Create a route first: an example needs a model name this gateway can resolve, and none is configured yet. Add a route in Routes (or connect a provider and refresh its models), then this configuration appears here.';

function openaiSurface(root: string) {
  return `${root}/v1`;
}

/**
 * Build the registry for a gateway reachable at `baseUrl`. Configuration bodies
 * are generated from that URL so a client always sees the address in use.
 */
export function listClientDefinitions(baseUrl: string, options: RegistryOptions = {}): ClientDefinition[] {
  const root = baseUrl.replace(/\/+$/, '');
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(root);
  const openaiBase = openaiSurface(root);
  const model = options.exampleModel?.trim() ? options.exampleModel.trim() : null;

  return [
    {
      id: 'jael',
      name: 'Jael',
      category: 'coding-agent',
      status: 'unverified',
      summary:
        'Jael is a separate application. Its gateway request path has not been verified.',
      connect: null,
      filename: '—',
      language: 'text',
      body: null,
      notes:
        'Not yet verified. The gateway offers a private contract for compatible applications. On loopback, send GET /v1/gateway/agent with a dedicated Bearer key. Check client = jael, then select a model before using POST /v1/gateway/agent/chat/completions. Jael itself still needs a client implementation.',
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      category: 'coding-agent',
      status: 'documented',
      summary: 'Point Claude Code at the gateway with the Anthropic-compatible endpoint.',
      connect: 'ANTHROPIC_BASE_URL plus ANTHROPIC_AUTH_TOKEN in the environment.',
      filename: 'PowerShell',
      language: 'powershell',
      body: local && model && /^[a-zA-Z0-9._:@/-]+$/.test(model) ? [
        '$env:ANTHROPIC_BASE_URL = "' + root + '"',
        '$env:ANTHROPIC_AUTH_TOKEN = $env:NEVERDARK_API_KEY',
        '$env:CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1"',
        'claude --model "' + model + '"',
      ].join('\n') : null,
      notes:
        'Claude Code reads ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN from the environment. Model names you pass with --model are resolved through your Routes, so use an alias you created there.',
    },
    {
      id: 'grok-build',
      name: 'Grok Build',
      category: 'coding-agent',
      status: 'documented',
      summary: 'Use a dedicated local Grok Build configuration with Chat Completions.',
      connect: 'Set GROK_HOME to a separate empty directory and NEVERDARK_API_KEY to the dedicated client key.',
      filename: '$GROK_HOME/config.toml',
      language: 'toml',
      body: local && model && !/[\x00-\x1f\x7f]/.test(model) ? [
        '[models]', 'default = "neverdark"', '', '[model.neverdark]',
        'name = "Neverdark Gateway"', 'model = ' + JSON.stringify(model),
        'base_url = ' + JSON.stringify(openaiBase), 'api_backend = "chat_completions"',
        'env_key = "NEVERDARK_API_KEY"', 'supports_backend_search = false',
      ].join('\n') : null,
      notes: !local ? 'Use the loopback gateway.' : model ? 'Check the model before running grok -m neverdark. Do not overwrite an existing configuration.' : NO_MODEL_NOTE,
    },
    {
      id: 'codex-cli',
      name: 'OpenAI Codex CLI',
      category: 'coding-agent',
      status: 'documented',
      summary: 'Run Codex with a separate Neverdark profile. No default provider or model is changed.',
      connect: 'Use an enabled Responses model and a dedicated gateway key in NEVERDARK_API_KEY.',
      filename: '~/.codex/neverdark.config.toml',
      language: 'toml',
      body: options.responseModels?.length ? codexProfile(openaiBase,options.responseModels[0]) : null,
      notes: options.responseModels?.length && !codexProfile(openaiBase,options.responseModels[0])
        ? 'Use a loopback or HTTPS gateway URL without embedded credentials, query or fragment.'
        : options.responseModels?.length
        ? 'For Codex CLI 0.180, save this separate profile in CODEX_HOME (normally ~/.codex). Confirm the base URL is your trusted gateway before use. If it exists, compare the file first. The guided terminal command requires an exact match and never writes your configuration. Set NEVERDARK_API_KEY securely in your session. Responses requires an explicitly unlimited key. Run codex --profile neverdark only when ready for provider charges. Revoke the key and remove this profile to disconnect.'
        : 'Enable Responses on an OpenAI-compatible model in Providers to generate a profile. Only local HTTP or trusted HTTPS endpoints are supported.',
      responseModels: options.responseModels,
    },
    {
      id: 'openai-sdk',
      name: 'OpenAI SDK (Python)',
      category: 'sdk',
      status: 'documented',
      summary: 'Any OpenAI-compatible SDK works by changing the base URL.',
      connect: 'base_url override plus the gateway key as the API key.',
      filename: 'client.py',
      language: 'python',
      body: model
        ? `import os\nfrom openai import OpenAI\n\nclient = OpenAI(\n    base_url="${openaiBase}",\n    api_key=os.environ["NEVERDARK_API_KEY"],\n)\n\nresponse = client.chat.completions.create(\n    model="${model}",\n    messages=[{"role": "user", "content": "Hello"}],\n)\nprint(response.choices[0].message.content)`
        : null,
      notes: model ? null : NO_MODEL_NOTE,
    },
    {
      id: 'openai-sdk-node',
      name: 'OpenAI SDK (Node)',
      category: 'sdk',
      status: 'documented',
      summary: 'Same base-URL swap for the TypeScript SDK.',
      connect: 'baseURL override plus the gateway key as the API key.',
      filename: 'client.ts',
      language: 'typescript',
      body: model
        ? `import OpenAI from 'openai';\n\nconst client = new OpenAI({\n  baseURL: '${openaiBase}',\n  apiKey: process.env.NEVERDARK_API_KEY,\n});\n\nconst stream = await client.chat.completions.create({\n  model: '${model}',\n  messages: [{ role: 'user', content: 'Hello' }],\n  stream: true,\n});\n\nfor await (const chunk of stream) {\n  process.stdout.write(chunk.choices[0]?.delta?.content ?? '');\n}`
        : null,
      notes: model ? null : NO_MODEL_NOTE,
    },
    {
      id: 'curl',
      name: 'cURL',
      category: 'sdk',
      status: 'tested',
      summary: 'Raw HTTP against the OpenAI-compatible surface.',
      connect: 'POST /v1/chat/completions with the gateway key as a bearer token.',
      filename: 'shell',
      language: 'bash',
      body: model
        ? `curl ${openaiBase}/chat/completions \\\n  -H "Authorization: Bearer $NEVERDARK_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "${model}",\n    "messages": [{"role": "user", "content": "Hello"}],\n    "stream": false\n  }'`
        : null,
      notes: model
        ? 'This exact request shape is covered by server/test/gateway.test.ts, which drives the real HTTP surface against a mock upstream.'
        : NO_MODEL_NOTE,
    },
    {
      id: 'cursor',
      name: 'Cursor',
      category: 'editor',
      status: 'unverified',
      summary: 'Cursor can route custom key requests through its own backend. Loopback access is not verified.',
      connect: 'Only use a reachable HTTPS endpoint if you consent to sharing a dedicated gateway key with Cursor.',
      filename: 'Cursor Settings > Models',
      language: 'text',
      body: safeRemote(openaiBase) && model
        ? ['OpenAI API Key: enter the dedicated client key in Cursor only','Override OpenAI Base URL: '+openaiBase,'Model: '+model].join('\n') : null,
      notes: 'Save your current settings first. Do not expose a private gateway for this setup. Restore the previous override and revoke the dedicated key to disconnect.',
    },
    {
      id: 'continue',
      name: 'Continue',
      category: 'editor',
      status: 'documented',
      summary: 'A custom OpenAI-compatible model entry in config.yaml.',
      connect: 'An openai provider entry with apiBase and apiKey.',
      filename: '~/.continue/config.yaml',
      language: 'yaml',
      body: model
        ? `models:\n  - name: Neverdark\n    provider: openai\n    model: ${model}\n    apiBase: ${openaiBase}\n    apiKey: \${{ env.NEVERDARK_API_KEY }}`
        : null,
      notes: model
        ? 'Continue resolves ${{ env.NEVERDARK_API_KEY }} from your environment; if your version does not, paste the issued key instead. The model is a name this gateway resolves today.'
        : NO_MODEL_NOTE,
    },
    {
      id: 'cline',
      name: 'Cline / Roo Code',
      category: 'editor',
      status: 'documented',
      summary: 'Use the "OpenAI Compatible" provider type in the extension settings.',
      connect: 'OpenAI-compatible provider with a base URL and key.',
      filename: 'settings',
      language: 'text',
      body: model
        ? `Provider:            OpenAI Compatible\nBase URL:            ${openaiBase}\nAPI Key:             the key you issued (keep it in NEVERDARK_API_KEY)\nModel ID:            ${model}`
        : null,
      notes: model ? null : NO_MODEL_NOTE,
    },
  ];
}

/**
 * The connection instructions for a client the operator registered.
 *
 * They describe this gateway's own contract — the endpoints it actually serves,
 * driven by its own tests — rather than a configuration taken from any named
 * application, so nothing is claimed about the client itself.
 */
export function customClientDefinition(
  baseUrl: string,
  client: { id: string; name: string; createdAt: number },
  options: RegistryOptions = {},
): ClientDefinition {
  const root = baseUrl.replace(/\/+$/, '');
  const openaiBase = openaiSurface(root);
  const model = options.exampleModel?.trim() ? options.exampleModel.trim() : null;

  return {
    id: client.id,
    name: client.name,
    category: 'custom',
    status: 'contract',
    summary: `An application you registered. It reaches the gateway with its own key, so its traffic, budget and spend are attributed to it.`,
    connect: `POST ${openaiBase}/chat/completions (OpenAI-compatible) or POST ${root}/v1/messages (Anthropic) with this client's key.`,
    filename: 'shell',
    language: 'bash',
    body: model
      ? `curl ${openaiBase}/chat/completions \\\n  -H "Authorization: Bearer $NEVERDARK_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "${model}",\n    "messages": [{"role": "user", "content": "Hello"}],\n    "stream": false\n  }'`
      : null,
    notes: `${
      model
        ? 'NEVERDARK_API_KEY holds the key issued to this client; it is shown once, when it is issued.'
        : NO_MODEL_NOTE
    } Responses and embeddings require explicit model permission. Batch and files are not served. No client-specific configuration is claimed here — these are the gateway's own endpoints.`,
  };
}

export function findClientDefinition(id: string): ClientDefinition | undefined {
  return listClientDefinitions('http://localhost:8787').find((client) => client.id === id);
}

function safeRemote(base:string) {
  if (!URL.canParse(base)) return false;
  const url=new URL(base);
  return url.protocol==='https:' && !url.username && !url.password && !url.search && !url.hash &&
    !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/.test(url.hostname);
}

export function codexProfile(base:string,model:string) {
  if (!URL.canParse(base)) return null;
  const url=new URL(base);
  if (!safeRemote(base) && !(['localhost','127.0.0.1','[::1]'].includes(url.hostname) &&
      ['http:','https:'].includes(url.protocol) && !url.username && !url.password && !url.hash && !url.search)) return null;
  return ['model_provider = "neverdark"', 'model = '+JSON.stringify(model),
    'web_search = "disabled"', '',
    '[model_providers.neverdark]', 'name = "Neverdark Gateway"', 'base_url = '+JSON.stringify(base),
    'env_key = "NEVERDARK_API_KEY"', 'wire_api = "responses"', 'request_max_retries = 0','stream_max_retries = 0'].join('\n');
}
