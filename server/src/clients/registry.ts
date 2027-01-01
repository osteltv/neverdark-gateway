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
  const openaiBase = openaiSurface(root);
  const model = options.exampleModel?.trim() ? options.exampleModel.trim() : null;

  return [
    {
      id: 'jael',
      name: 'Jael',
      category: 'coding-agent',
      status: 'unverified',
      summary:
        'Jael is a separate AI coding agent, still in development, that routes its model traffic through this gateway instead of holding provider credentials of its own.',
      connect: null,
      filename: '—',
      language: 'text',
      body: null,
      notes:
        'Not yet verified. Jael is in development and the gateway has not been tested against a Jael build, so no environment variables, endpoints, credential format or model-routing mechanism are claimed here. Provision a key and read GET /v1/gateway/capabilities to see exactly what this gateway offers; Jael-specific configuration will be documented once it has been tested against the real application.',
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      category: 'coding-agent',
      status: 'documented',
      summary: 'Point Claude Code at the gateway with the Anthropic-compatible endpoint.',
      connect: 'ANTHROPIC_BASE_URL plus ANTHROPIC_AUTH_TOKEN in the environment.',
      filename: 'shell',
      language: 'bash',
      body: `export ANTHROPIC_BASE_URL="${root}"\nexport ANTHROPIC_AUTH_TOKEN="$NEVERDARK_API_KEY"\n\n# Then run as usual\nclaude`,
      notes:
        'Claude Code reads ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN from the environment. Model names you pass with --model are resolved through your Routes, so use an alias you created there.',
    },
    {
      id: 'codex-cli',
      name: 'OpenAI Codex CLI',
      category: 'coding-agent',
      status: 'documented',
      summary: 'Register the gateway as a custom OpenAI-compatible provider in ~/.codex/config.toml.',
      connect: 'A model_providers entry with wire_api = "chat" and an env_key holding the gateway key.',
      filename: '~/.codex/config.toml',
      language: 'toml',
      body: model
        ? `model = "${model}"\nmodel_provider = "neverdark"\n\n[model_providers.neverdark]\nname = "Neverdark Gateway"\nbase_url = "${openaiBase}"\nenv_key = "NEVERDARK_API_KEY"\nwire_api = "chat"`
        : null,
      notes: model
        ? 'Export NEVERDARK_API_KEY with your gateway key. `model` is set to a name this gateway resolves today; any other route alias or "provider/model" works too. wire_api = "chat" selects Chat Completions. Native Responses requires explicit model permission.'
        : NO_MODEL_NOTE,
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
      status: 'documented',
      summary: 'Override the OpenAI base URL so Cursor requests are routed by the gateway.',
      connect: 'OpenAI base URL override plus the gateway key.',
      filename: 'settings',
      language: 'text',
      body: `OpenAI API Key:  the key you issued (keep it in NEVERDARK_API_KEY)\nOverride OpenAI Base URL:  ${openaiBase}\n\nUse Cursor's model name field to enter a route alias\nyou created, or "provider/model".`,
      notes: 'Cursor manages its own model list; the alias you enter must exist in Routes or match a provider model.',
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
    } The gateway proxies chat completions and messages only: /v1/responses, embeddings, batch and files are not served. No client-specific configuration is claimed here — these are the gateway's own endpoints.`,
  };
}

export function findClientDefinition(id: string): ClientDefinition | undefined {
  return listClientDefinitions('http://localhost:8787').find((client) => client.id === id);
}
