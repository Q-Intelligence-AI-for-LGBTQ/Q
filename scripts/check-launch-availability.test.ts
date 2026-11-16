import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { createLaunchAvailabilityHandler } from '../server/launchAvailability';

test('availability distinguishes deliberate maintenance from missing configuration, failed queries and malformed data', async () => {
  let result: { data: { value: unknown } | null; error: unknown } = { data: { value: true }, error: null };
  let configured = true, fail = false;
  const app = express();
  app.get('/launch', createLaunchAvailabilityHandler(async () => {
    if (!configured) return null;
    if (fail) throw new Error('PRIVATE_BACKEND_FAILURE');
    return result;
  }));
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const read = async (status: number, enabled?: boolean) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/launch`);
    assert.equal(response.status, status); assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    if (status === 200) assert.deepEqual(body, { enabled });
    else { assert.equal(body.enabled, undefined); assert.equal(body.error, 'App availability could not be checked. Please try again.'); }
  };
  try {
    await read(200, true);
    result = { data: { value: false }, error: null }; await read(200, false);
    result = { data: null, error: null }; await read(200, false);
    result = { data: null, error: { message: 'PRIVATE_QUERY_FAILURE' } }; await read(503);
    result = { data: { value: 'true' }, error: null }; await read(503);
    fail = true; await read(503); fail = false;
    configured = false; await read(503);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
