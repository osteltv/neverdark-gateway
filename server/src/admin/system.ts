import type { FastifyInstance } from 'fastify';
import { config } from '../env.ts';
import { db, getSetting, setSetting } from '../db.ts';
import { requireAdmin } from './auth.ts';
import { listProviders, listModels } from '../providers/index.ts';
import { listCircuits } from '../routing.ts';

const STARTED_AT = Date.now();

export function gatewayBaseUrl(): string {
  return getSetting('publicBaseUrl') ?? `http://localhost:${config.port}`;
}

interface AgentTemplate {
  id: string;
  name: string;
  category: 'coding-agent' | 'sdk' | 'editor';
  verified: boolean;
  summary: string;
  language: string;
  filename: string;
  body: string;
  notes?: string;
}

function agentTemplates(baseUrl: string): AgentTemplate[] {
  const root = baseUrl.replace(/\/+$/, '');
  const openaiBase = `${root}/v1`;
  return [
    {
      id: 'claude-code',
      name: 'Claude Code',
      category: 'coding-agent',
      verified: true,
      summary: 'Point Claude Code at the gateway with the Anthropic-compatible endpoint.',
      language: 'bash',
      filename: 'shell',
      body: `export ANTHROPIC_BASE_URL="${root}"\nexport ANTHROPIC_AUTH_TOKEN="ndg_your_gateway_key"\n\n# Then run as usual\nclaude`,
      notes: 'Claude Code reads ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN from the environment. Model names you pass with --model are resolved through your Routes, so create an alias such as "claude-sonnet" first.',
    },
    {
      id: 'codex-cli',
      name: 'OpenAI Codex CLI',
      category: 'coding-agent',
      verified: true,
      summary: 'Register the gateway as a custom OpenAI-compatible provider in ~/.codex/config.toml.',
      language: 'toml',
      filename: '~/.codex/config.toml',
      body: `model = "your-route-alias"\nmodel_provider = "neverdark"\n\n[model_providers.neverdark]\nname = "Neverdark Gateway"\nbase_url = "${openaiBase}"\nenv_key = "NEVERDARK_API_KEY"\nwire_api = "chat"`,
      notes: 'Export NEVERDARK_API_KEY with your gateway key. Set `model` to an alias from Routes, or to "provider/model".',
    },
    {
      id: 'openai-sdk',
      name: 'OpenAI SDK (Python)',
      category: 'sdk',
      verified: true,
      summary: 'Any OpenAI-compatible SDK works by changing the base URL.',
      language: 'python',
      filename: 'client.py',
      body: `from openai import OpenAI\n\nclient = OpenAI(\n    base_url="${openaiBase}",\n    api_key="ndg_your_gateway_key",\n)\n\nresponse = client.chat.completions.create(\n    model="fast",           # a route alias\n    messages=[{"role": "user", "content": "Hello"}],\n)\nprint(response.choices[0].message.content)`,
    },
    {
      id: 'openai-sdk-node',
      name: 'OpenAI SDK (Node)',
      category: 'sdk',
      verified: true,
      summary: 'Same base-URL swap for the TypeScript SDK.',
      language: 'typescript',
      filename: 'client.ts',
      body: `import OpenAI from 'openai';\n\nconst client = new OpenAI({\n  baseURL: '${openaiBase}',\n  apiKey: 'ndg_your_gateway_key',\n});\n\nconst stream = await client.chat.completions.create({\n  model: 'fast',\n  messages: [{ role: 'user', content: 'Hello' }],\n  stream: true,\n});\n\nfor await (const chunk of stream) {\n  process.stdout.write(chunk.choices[0]?.delta?.content ?? '');\n}`,
    },
    {
      id: 'curl',
      name: 'cURL',
      category: 'sdk',
      verified: true,
      summary: 'Raw HTTP against the OpenAI-compatible surface.',
      language: 'bash',
      filename: 'shell',
      body: `curl ${openaiBase}/chat/completions \\\n  -H "Authorization: Bearer ndg_your_gateway_key" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "fast",\n    "messages": [{"role": "user", "content": "Hello"}],\n    "stream": false\n  }'`,
    },
    {
      id: 'cursor',
      name: 'Cursor',
      category: 'editor',
      verified: true,
      summary: 'Override the OpenAI base URL so Cursor requests are routed by the gateway.',
      language: 'text',
      filename: 'settings',
      body: `OpenAI API Key:  ndg_your_gateway_key\nOverride OpenAI Base URL:  ${openaiBase}\n\nUse Cursor's model name field to enter a route alias\nsuch as "fast" or "provider/model".`,
      notes: 'Cursor manages its own model list; aliases you enter must exist in Routes or match a provider model.',
    },
    {
      id: 'continue',
      name: 'Continue',
      category: 'editor',
      verified: true,
      summary: 'A custom OpenAI-compatible model entry in config.yaml.',
      language: 'yaml',
      filename: '~/.continue/config.yaml',
      body: `models:\n  - name: Neverdark\n    provider: openai\n    model: fast\n    apiBase: ${openaiBase}\n    apiKey: ndg_your_gateway_key`,
    },
    {
      id: 'cline',
      name: 'Cline / Roo Code',
      category: 'editor',
      verified: true,
      summary: 'Use the "OpenAI Compatible" provider type in the extension settings.',
      language: 'text',
      filename: 'settings',
      body: `Provider:            OpenAI Compatible\nBase URL:            ${openaiBase}\nAPI Key:             ndg_your_gateway_key\nModel ID:            fast`,
    },
  ];
}

export async function registerSystemRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/system/info', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const providers = listProviders();
    const models = listModels();
    const keys = db.prepare('SELECT COUNT(*) AS count FROM api_keys').get() as { count: number };
    const routes = db.prepare('SELECT COUNT(*) AS count FROM routes').get() as { count: number };
    const requests = db.prepare('SELECT COUNT(*) AS count FROM requests').get() as { count: number };
    return reply.send({
      version: config.version,
      uptimeMs: Date.now() - STARTED_AT,
      baseUrl: gatewayBaseUrl(),
      counts: {
        providers: providers.length,
        models: models.length,
        routes: routes.count,
        keys: keys.count,
        requests: requests.count,
      },
      endpoints: {
        openai: '/v1/chat/completions',
        models: '/v1/models',
        anthropic: '/v1/messages',
      },
      circuits: listCircuits(),
    });
  });

  app.patch('/api/system/settings', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const body = (request.body ?? {}) as { baseUrl?: string };
    if (typeof body.baseUrl === 'string') {
      const value = body.baseUrl.trim().replace(/\/+$/, '');
      if (!/^https?:\/\/.+/.test(value)) {
        return reply.code(400).send({ error: { message: 'Base URL must start with http:// or https://' } });
      }
      setSetting('publicBaseUrl', value);
    }
    return reply.send({ ok: true, baseUrl: gatewayBaseUrl() });
  });

  app.get('/api/system/agents', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    return reply.send({ baseUrl: gatewayBaseUrl(), agents: agentTemplates(gatewayBaseUrl()) });
  });

  app.get('/api/system/health', async (request, reply) => {
    if (!requireAdmin(request, reply)) return;
    const providers = listProviders().map((provider) => ({
      id: provider.id,
      name: provider.name,
      kind: provider.kind,
      enabled: Boolean(provider.enabled),
      models: listModels(provider.id).length,
    }));
    return reply.send({
      ok: true,
      uptimeMs: Date.now() - STARTED_AT,
      database: config.dbPath.replace(/^.*\//, ''),
      providers,
      circuits: listCircuits(),
    });
  });
}
