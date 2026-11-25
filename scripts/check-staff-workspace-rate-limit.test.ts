import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request, Response as ExpressResponse } from 'express';
import { getAuthenticatedUser } from '../server/middleware.js';
import { createRateLimitMiddleware } from '../server/security.js';

test('staff workspace quota follows the verified user across routes and sessions', async (t) => {
  const originalUrl = process.env.VITE_SUPABASE_URL;
  const originalKey = process.env.VITE_SUPABASE_ANON_KEY;
  process.env.VITE_SUPABASE_URL = 'https://q-test.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'test-key';
  t.after(() => {
    if (originalUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.VITE_SUPABASE_ANON_KEY;
    else process.env.VITE_SUPABASE_ANON_KEY = originalKey;
  });
  const auth = t.mock.method(globalThis, 'fetch', async (_url, options?: RequestInit) => {
    const token = new Headers(options?.headers).get('authorization');
    if (token === 'Bearer invalid') return Response.json({ message: 'Invalid token' }, { status: 401 });
    return Response.json({ id: token === 'Bearer bob' ? 'bob' : 'alice' });
  });
  const counts = new Map<string, number>();
  const limiter = createRateLimitMiddleware(() => ({
    async rpc(_name: string, params: { bucket_key: string; maximum_requests: number; window_seconds: number }) {
      assert.equal(params.maximum_requests, 120);
      assert.equal(params.window_seconds, 60);
      const count = (counts.get(params.bucket_key) ?? 0) + 1;
      counts.set(params.bucket_key, count);
      return { data: [{ allowed: count <= 1, retry_after_seconds: 42 }] };
    },
  }));

  async function call(path: string, token: string) {
    const req = { path, method: 'GET', ip: '192.0.2.1', headers: { authorization: `Bearer ${token}` }, header: () => undefined } as unknown as Request;
    const headers = new Map<string, string>();
    let status = 200;
    let continued = false;
    const res = {
      setHeader: (key: string, value: string) => headers.set(key, value),
      status: (code: number) => { status = code; return res; },
      json: () => undefined,
    };
    await limiter(req, res as unknown as ExpressResponse, () => { continued = true; });
    if (continued && path.startsWith('/comms')) await getAuthenticatedUser(req);
    return { status, headers, continued };
  }

  assert.equal((await call('/comms/accounts/1/folders', 'alice')).continued, true);
  assert.equal(auth.mock.callCount(), 1);
  const throttled = await call('/support/staff/requests', 'alice-refreshed');
  assert.equal(throttled.status, 429);
  assert.equal(throttled.headers.get('Retry-After'), '42');
  assert.equal((await call('/comms/tickets/example/history', 'bob')).continued, true);
  assert.equal((await call('/comms/accounts/1/folders', 'invalid')).continued, true);
  assert.equal((await call('/unrelated', 'alice')).status, 429);
});
