import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError } from '../errors.ts';
import { findModel, getProviderByName } from '../providers/index.ts';
import { authenticateGateway } from './auth.ts';

export const agentBase='/v1/gateway/agent';

export function authenticateAgent(request:FastifyRequest) {
  // Inspect the socket itself, never forwarding headers or the supplied Host.
  if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(request.raw.socket.remoteAddress ?? ''))
    throw new ApiError(403,'local_only','A loopback connection is required.');
  if (Object.keys(request.headers).some(k=>k==='forwarded'||k.startsWith('x-forwarded-')||k==='via'))
    throw new ApiError(403,'local_only','Use a direct loopback connection without a proxy.');
  if (!/^Bearer [^\s]+$/i.test(request.headers.authorization ?? '') || request.headers['x-api-key']!==undefined)
    throw new ApiError(401,'invalid_api_key','Supply one Bearer client key.');
  const identity=authenticateGateway(request);
  if (!identity.client) throw new ApiError(403,'client_key_required','Use a dedicated registered client key.');
  if (Object.keys(request.query as object).length)
    throw new ApiError(400,'invalid_request_error','Query parameters are not supported.');
  return identity;
}

const roles=['system','user','assistant'] as const;
const agentRequest=z.object({
  model:z.string().trim().min(1),
  messages:z.array(z.object({
    role:z.enum(roles),
    content:z.union([
      z.string().min(1),
      z.array(z.object({type:z.literal('text'),text:z.string().min(1)}).strict())
        .min(1).transform(parts=>parts.map(part=>part.text).join('')),
    ]),
  }).strict()).min(1),
  stream:z.boolean().optional(),
  stream_options:z.object({include_usage:z.boolean()}).strict().optional(),
  max_completion_tokens:z.number().int().positive().safe().optional(),
  max_tokens:z.number().int().positive().safe().optional(),
  temperature:z.number().min(0).max(2).optional(),
  top_p:z.number().min(0).max(1).optional(),
}).strict();

export const agentInputs={
  roles,fields:Object.keys(agentRequest.shape),content:['string','text_parts'],
  streamOptions:['include_usage'],cancel:'disconnect',
};

export function knownAgentTargets(targets:{providerId:string;model:string}[]) {
  return targets.length>0 && targets.every(target=>Boolean(findModel(target.providerId,target.model)?.enabled));
}

export function agentChat(body:unknown) {
  const parsed=agentRequest.safeParse(body);
  if (!parsed.success)
    throw new ApiError(400,'invalid_request_error','Expected model and text messages. Optional fields: stream, stream_options.include_usage, max_tokens or max_completion_tokens, temperature, top_p.');
  const {max_completion_tokens,max_tokens,stream_options,...rest}=parsed.data;
  if (stream_options && !rest.stream)
    throw new ApiError(400,'invalid_request_error','stream_options requires stream=true.');
  if (max_completion_tokens!==undefined && max_tokens!==undefined)
    throw new ApiError(400,'invalid_request_error','Supply only one token limit.');
  return {includeUsage:stream_options?.include_usage ?? true,
    chat:{...rest,max_tokens:max_tokens ?? max_completion_tokens,strictAgent:true}};
}

export function explicitAgentTarget(model:string) {
  const [name,...parts]=model.split('/');
  const provider=getProviderByName(name);
  return !!(provider?.enabled && parts.length && findModel(provider.id,parts.join('/'))?.enabled);
}
