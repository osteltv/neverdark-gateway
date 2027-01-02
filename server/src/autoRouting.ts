import { createHash } from 'node:crypto';
import type { ChatRequest, ModelRow, ProviderRow, RouteTarget } from './types.ts';
import { getProvider, listModels } from './providers/index.ts';

export const chatFeatures = ['chat/completions','stream','tools','tool_choice','parallel_tool_calls','image_url','json_object','json_schema'];

export function localProvider(provider: ProviderRow) {
  let host:string;
  try { host = new URL(provider.base_url).hostname; } catch { return false; }
  return host === '127.0.0.1' || host === '[::1]' || host === 'localhost';
}

// Bind permission to this destination, not just a mutable provider name.
export function scopeFor(provider: ProviderRow): RouteTarget {
  return { providerId:provider.id, model:'*', destination:createHash('sha256').update(provider.base_url).digest('hex') };
}

export function verified(provider: ProviderRow) {
  let url:URL;
  try { url=new URL(provider.base_url); } catch { return false; }
  if (url.username || url.password || url.search || url.hash || !['http:','https:'].includes(url.protocol)) return false;
  return provider.kind === 'openai' && provider.enabled === 1 && provider.last_test_ok === 1 &&
    !!provider.last_test_at && (localProvider(provider) || url.protocol === 'https:');
}

export function eligible(model: ModelRow, request?: ChatRequest): boolean {
  if (model.enabled !== 1 || model.priced !== 1 || model.input_price !== 0 || model.output_price !== 0 || model.auto_blocked) return false;
  let raw:unknown;
  try { raw=JSON.parse(model.chat_features ?? model.discovered_features ?? '[]'); } catch { return false; }
  if (!Array.isArray(raw)) return false;
  const features = new Set(raw);
  if (!features.has('chat/completions')) return false;
  if (!request) return true;
  if (request.stream && !features.has('stream')) return false;
  if (request.max_tokens != null && (!Number.isSafeInteger(request.max_tokens) || request.max_tokens < 1 ||
      !Number.isSafeInteger(model.context_window) || !model.context_window || request.max_tokens >= model.context_window)) return false;
  if (request.parallel_tool_calls!=null && !features.has('parallel_tool_calls')) return false;
  if (request.tool_choice != null && !features.has('tool_choice')) return false;
  if ((request.tools?.length || request.tool_choice != null) && !features.has('tools')) return false;
  if (request.response_format != null) {
    const type = request.response_format.type;
    if (type !== 'text' && !((type === 'json_schema' || type === 'json_object') && features.has(type))) return false;
  }
  return request.messages.every(m => {
    if ((m.role === 'tool' || m.tool_calls?.length || m.tool_call_id) && !features.has('tools')) return false;
    if (!Array.isArray(m.content)) return m.content === null || typeof m.content === 'string';
    return m.content.every(part => part?.type === 'text' || (part?.type === 'image_url' && features.has('image_url')));
  });
}

export function autoTargets(scopes: RouteTarget[], request?: ChatRequest) {
  const seen = new Set<string>();
  const targets: RouteTarget[] = [];
  for (const scope of scopes) {
    const p = getProvider(scope.providerId);
    if (!p || seen.has(p.id) || !verified(p) || scope.destination !== scopeFor(p).destination) continue;
    seen.add(p.id);
    for (const m of listModels(p.id)) {
      if (eligible(m, request)) targets.push({...scope,model:m.model_id});
    }
  }
  return targets;
}
