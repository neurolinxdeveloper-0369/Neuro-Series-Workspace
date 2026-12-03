import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import express from 'express';

test('routine lists distinguish database unavailability from a genuine empty list and denied home access', async context => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const { db } = await import('../dist/config/database.js');
  const { authService } = await import('../dist/modules/auth/auth.service.js');
  const { routineRouter } = await import('../dist/modules/routines/routine.controller.js');
  const owner = randomUUID(), home = randomUUID();
  let unavailable = true, ownsHome = true, routineReads = 0;
  context.mock.method(db, 'query', async (query, values) => {
    if (typeof query === 'object' && query.text.includes('AS revoked')) return { rows: [{ revoked: false }] };
    if (typeof query === 'string' && query.startsWith('SELECT 1 FROM homes')) return { rowCount: ownsHome ? 1 : 0, rows: [] };
    assert.equal(query, 'SELECT * FROM routines WHERE 1=1 AND home_id = $1 AND user_id = $2 ORDER BY created_at DESC');
    assert.deepEqual(values, [home, owner]); routineReads++;
    if (unavailable) throw new Error('PRIVATE DATABASE CONNECTION AND SQL DETAILS');
    return { rows: [] };
  });
  const app = express(); app.use('/routines', routineRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/routines?homeId=' + home;
  const headers = { Authorization: 'Bearer ' + authService.generateToken(owner) };
  try {
    let response = await fetch(url, { headers });
    assert.equal(response.status, 503); assert.deepEqual(await response.json(), { success: false, error: 'Could not load routines. Please try again.' });
    unavailable = false; response = await fetch(url, { headers });
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), { success: true, routines: [] });
    ownsHome = false; response = await fetch(url, { headers });
    assert.equal(response.status, 404); assert.equal((await response.json()).error, 'Location not found');
    assert.equal(routineReads, 2);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
