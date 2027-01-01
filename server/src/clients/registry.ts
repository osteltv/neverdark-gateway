/**
 * Known clients that can talk to this gateway.
 *
 * A client entry is a first-class integration, not a documentation snippet. It
 * carries an honest verification status, the configuration the client needs, and
 * — once provisioned — its own gateway key, so requests can be attributed to the
 * client that made them and budgets can be set per client.
 *
 * The registry is client-neutral by construction: nothing in the gateway's
 * request path knows about a specific client. Jael is flagged `flagship` because
 * it is the product this gateway is developed alongside; it still goes through
 * exactly the same contract every other client uses.
 *
 * `status` states how far the integration has actually been verified:
 *   - `tested`     exercised end to end by this repository's automated tests
 *   - `documented` configuration taken from the client's own documentation; not run here
 *   - `unverified` declared, but no verified configuration exists yet
 *   - `contract`   a client the operator registered themselves. The gateway's own
 *                  endpoints are documented and tested; nothing is claimed about
 *                  that particular application.
 */
export type ClientStatus = 'tested' | 'documented' | 'unverified' | 'contract';

export type ClientCategory = 'coding-agent' | 'sdk' | 'editor' | 'custom';

export interface ClientDefinition {
  id: string;
  name: string;
  category: ClientCategory;
  /** Listed first, and given its own section in the UI. */
  flagship: boolean;
  status: ClientStatus;
  summary: string;
  /** How the client reaches the gateway, when that is known. */
  connect: string | null;
  filename: string;
  language: string;
  /** Configuration the operator pastes into the client. `null` when none is verified. */
  body: string | null;
  notes: string | null;
}

function openaiSurface(root: string) {
  return `${root}/v1`;
}

/**
 * Build the registry for a gateway reachable at `baseUrl`. Configuration bodies
 * are generated from that URL so a client always sees the address in use.
 */
export function listClientDefinitions(baseUrl: string): ClientDefinition[] {
  const root = baseUrl.replace(/\/+$/, '');
  const openaiBase = openaiSurface(root);

  return [
    {
      id: 'jael',
      name: 'Jael',
      category: 'coding-agent',
      flagship: true,
      status: 'unverified',
      summary:
        'Flagship integration. Jael is a separate AI coding agent that routes its model traffic through this gateway instead of holding provider credentials of its own.',
      connect: null,
      filename: '—',
      language: 'text',
      body: null,
      notes:
        'No verified configuration yet. The gateway has not been tested against a Jael build, so no environment variables, endpoints, credential format or model-routing mechanism are claimed here. Provision a key and read GET /v1/gateway/capabilities to see exactly what this gateway offers; Jael-specific configuration will be documented once it has been tested against the real application.',
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      category: 'coding-agent',
      flagship: false,
      status: 'documented',
      summary: 'Point Claude Code at the gateway with the Anthropic-compatible endpoint.',
      connect: 'ANTHROPIC_BASE_URL plus ANTHROPIC_AUTH_TOKEN in the environment.',
      filename: 'shell',
      language: 'bash',
      body: `export ANTHROPIC_BASE_URL="${root}"\nexport ANTHROPIC_AUTH_TOKEN="ndg_your_gateway_key"\n\n# Then run as usual\nclaude`,
      notes:
        'Claude Code reads ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN from the environment. Model names you pass with --model are resolved through your Routes, so create an alias such as "claude-sonnet" first.',
    },
    {
      id: 'codex-cli',
      name: 'OpenAI Codex CLI',
      category: 'coding-agent',
      flagship: false,
      status: 'documented',
      summary: 'Register the gateway as a custom OpenAI-compatible provider in ~/.codex/config.toml.',
      connect: 'A model_providers entry with wire_api = "chat" and an env_key holding the gateway key.',
      filename: '~/.codex/config.toml',
      language: 'toml',
      body: `model = "your-route-alias"\nmodel_provider = "neverdark"\n\n[model_providers.neverdark]\nname = "Neverdark Gateway"\nbase_url = "${openaiBase}"\nenv_key = "NEVERDARK_API_KEY"\nwire_api = "chat"`,
      notes:
        'Export NEVERDARK_API_KEY with your gateway key. Set `model` to an alias from Routes, or to "provider/model". wire_api = "chat" is required because the gateway does not proxy OpenAI\'s Responses API.',
    },
    {
      id: 'openai-sdk',
      name: 'OpenAI SDK (Python)',
      category: 'sdk',
      flagship: false,
      status: 'documented',
      summary: 'Any OpenAI-compatible SDK works by changing the base URL.',
      connect: 'base_url override plus the gateway key as the API key.',
      filename: 'client.py',
      language: 'python',
      body: `from openai import OpenAI\n\nclient = OpenAI(\n    base_url="${openaiBase}",\n    api_key="ndg_your_gateway_key",\n)\n\nresponse = client.chat.completions.create(\n    model="fast",           # a route alias\n    messages=[{"role": "user", "content": "Hello"}],\n)\nprint(response.choices[0].message.content)`,
      notes: null,
    },
    {
      id: 'openai-sdk-node',
      name: 'OpenAI SDK (Node)',
      category: 'sdk',
      flagship: false,
      status: 'documented',
      summary: 'Same base-URL swap for the TypeScript SDK.',
      connect: 'baseURL override plus the gateway key as the API key.',
      filename: 'client.ts',
      language: 'typescript',
      body: `import OpenAI from 'openai';\n\nconst client = new OpenAI({\n  baseURL: '${openaiBase}',\n  apiKey: 'ndg_your_gateway_key',\n});\n\nconst stream = await client.chat.completions.create({\n  model: 'fast',\n  messages: [{ role: 'user', content: 'Hello' }],\n  stream: true,\n});\n\nfor await (const chunk of stream) {\n  process.stdout.write(chunk.choices[0]?.delta?.content ?? '');\n}`,
      notes: null,
    },
    {
      id: 'curl',
      name: 'cURL',
      category: 'sdk',
      flagship: false,
      status: 'tested',
      summary: 'Raw HTTP against the OpenAI-compatible surface.',
      connect: 'POST /v1/chat/completions with the gateway key as a bearer token.',
      filename: 'shell',
      language: 'bash',
      body: `curl ${openaiBase}/chat/completions \\\n  -H "Authorization: Bearer ndg_your_gateway_key" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "fast",\n    "messages": [{"role": "user", "content": "Hello"}],\n    "stream": false\n  }'`,
      notes:
        'This exact request is covered by server/test/gateway.test.ts, which drives the real HTTP surface against a mock upstream.',
    },
    {
      id: 'cursor',
      name: 'Cursor',
      category: 'editor',
      flagship: false,
      status: 'documented',
      summary: 'Override the OpenAI base URL so Cursor requests are routed by the gateway.',
      connect: 'OpenAI base URL override plus the gateway key.',
      filename: 'settings',
      language: 'text',
      body: `OpenAI API Key:  ndg_your_gateway_key\nOverride OpenAI Base URL:  ${openaiBase}\n\nUse Cursor's model name field to enter a route alias\nsuch as "fast" or "provider/model".`,
      notes: 'Cursor manages its own model list; aliases you enter must exist in Routes or match a provider model.',
    },
    {
      id: 'continue',
      name: 'Continue',
      category: 'editor',
      flagship: false,
      status: 'documented',
      summary: 'A custom OpenAI-compatible model entry in config.yaml.',
      connect: 'An openai provider entry with apiBase and apiKey.',
      filename: '~/.continue/config.yaml',
      language: 'yaml',
      body: `models:\n  - name: Neverdark\n    provider: openai\n    model: fast\n    apiBase: ${openaiBase}\n    apiKey: ndg_your_gateway_key`,
      notes: null,
    },
    {
      id: 'cline',
      name: 'Cline / Roo Code',
      category: 'editor',
      flagship: false,
      status: 'documented',
      summary: 'Use the "OpenAI Compatible" provider type in the extension settings.',
      connect: 'OpenAI-compatible provider with a base URL and key.',
      filename: 'settings',
      language: 'text',
      body: `Provider:            OpenAI Compatible\nBase URL:            ${openaiBase}\nAPI Key:             ndg_your_gateway_key\nModel ID:            fast`,
      notes: null,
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
): ClientDefinition {
  const root = baseUrl.replace(/\/+$/, '');
  const openaiBase = openaiSurface(root);

  return {
    id: client.id,
    name: client.name,
    category: 'custom',
    flagship: false,
    status: 'contract',
    summary: `An application you registered. It reaches the gateway with its own key, so its traffic, budget and spend are attributed to it.`,
    connect: `POST ${openaiBase}/chat/completions (OpenAI-compatible) or POST ${root}/v1/messages (Anthropic) with this client's key.`,
    filename: 'shell',
    language: 'bash',
    body: `curl ${openaiBase}/chat/completions \\\n  -H "Authorization: Bearer ndg_your_gateway_key" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "fast",\n    "messages": [{"role": "user", "content": "Hello"}],\n    "stream": false\n  }'`,
    notes:
      'Replace ndg_your_gateway_key with the key issued to this client, and "fast" with a route alias from Routes or a "provider/model" name from /v1/models. The gateway proxies chat completions and messages only: /v1/responses, embeddings, batch and files are not served. No client-specific configuration is claimed here — these are the gateway\'s own endpoints.',
  };
}

export function findClientDefinition(id: string): ClientDefinition | undefined {
  return listClientDefinitions('http://localhost:8787').find((client) => client.id === id);
}
