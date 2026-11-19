import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import type { Express } from 'express';

// Exercise real Express middleware without depending on loopback network access.
export function appFetch(app: Express): typeof fetch {
  return (async (input: any, init: RequestInit = {}) => new Promise<Response>((resolve, reject) => {
    const url = new URL(String(input));
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.method = init.method || 'GET'; req.url = url.pathname + url.search;
    req.headers = Object.fromEntries(new Headers(init.headers).entries());
    req.headers.host = url.host;
    const body = init.body ? Buffer.from(init.body as any) : Buffer.alloc(0);
    if (body.length) req.headers['content-length'] = String(body.length);
    const res = new ServerResponse(req);
    const chunks: Buffer[] = [];
    res.write = ((chunk: any, encoding?: any) => { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding as BufferEncoding : undefined)); return true; }) as any;
    res.end = ((chunk?: any, encoding?: any) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding as BufferEncoding : undefined));
      const headers = new Headers();
      for (const [key, value] of Object.entries(res.getHeaders())) if (value !== undefined) for (const item of Array.isArray(value) ? value : [value]) headers.append(key, String(item));
      resolve(new Response([204,304].includes(res.statusCode) ? null : Buffer.concat(chunks), { status: res.statusCode, headers }));
      return res;
    }) as any;
    req.on('error', reject);
    app(req, res);
    if (body.length) req.push(body);
    req.push(null);
  })) as typeof fetch;
}
