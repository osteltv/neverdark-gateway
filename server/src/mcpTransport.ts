import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import ipaddr from 'ipaddr.js';

function publicAddress(address: string) {
  const ip = ipaddr.parse(address);
  if (ip.range() !== 'unicast') return false;
  if (ip.kind() === 'ipv4') return ip.toString() !== '168.63.129.16';
  const [a,b] = ip.toByteArray();
  return (a & 224) === 32 && !(a === 32 && (b === 2 || (b === 1 && ip.toByteArray()[2] < 2)));
}

export async function destination(raw: string) {
  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash ||
      /(^|\.)(localhost|local|internal|home\.arpa)$/.test(host) || (!host.includes('.') && !host.includes(':')))
    throw new Error('Invalid MCP destination');
  const answers = ipaddr.isValid(host) ? [{address: host}] : await dns.lookup(host, {all:true, verbatim:true});
  if (!answers.length || !answers.every(item => publicAddress(item.address))) throw new Error('Invalid MCP destination');
  return {url, address: answers[0].address};
}

export async function postMcp(raw: string, headers: Record<string,string>, body: string, signal: AbortSignal, method: 'POST'|'DELETE' = 'POST') {
  if (new URL(raw).protocol!=='https:' && Object.keys(headers).some(name=>/^(authorization|x-api-key)$/i.test(name)))
    throw new Error('Credentials require HTTPS.');
  const {url,address} = await destination(raw);
  signal.throwIfAborted();
  const transport = url.protocol === 'https:' ? https : http;
  // Retain the original hostname for TLS and Host. No second DNS lookup, pooling or redirects.
  return new Promise<Response>((resolve,reject) => {
    const req = transport.request(url, {
      method, signal, agent:false, family:address.includes(':') ? 6 : 4,
      lookup: (_, _options, done) => done(null,address,address.includes(':') ? 6 : 4),
      headers: {...headers, host:url.host, 'content-length': Buffer.byteLength(body)},
    }, res => {
      const status = res.statusCode ?? 500;
      // Preserve only the status of an expired negotiated session, never its body.
      if (status===404 && headers['mcp-session-id']) {
        res.destroy();
        resolve(new Response(null,{status}));
        return;
      }
      if (status < 200 || status >= 300) { res.destroy(); reject(new Error('MCP request refused')); return; }
      const responseHeaders = new Headers();
      for (const key of ['content-type','mcp-session-id']) {
        const value = res.headers[key];
        if (typeof value === 'string') responseHeaders.set(key,value);
      }
      const empty = status === 204 || status === 205;
      if (empty) res.resume();
      resolve(new Response(empty ? null : Readable.toWeb(res) as ReadableStream, {status,headers:responseHeaders}));
    });
    req.on('error',reject);
    req.end(body);
  });
}
