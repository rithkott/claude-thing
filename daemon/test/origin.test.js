// A web page must not be able to drive the daemon: browsers attach Origin to
// every websocket and cross-site POST, so a foreign one is refused. The relays,
// Claude Code's hooks and curl send none.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const PORT = 20000 + Math.floor(Math.random() * 20000);
process.env.CLAUDE_THING_PORT = String(PORT);
// /api/hooks/* rewrites settings.json; never the real one.
process.env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'origin-test-'));

const { createHttpServer } = await import('../src/http-server.js');
const { createHub } = await import('../src/hub.js');

const events = [];
const hub = createHub();
const server = await createHttpServer({
  hub,
  store: { count: () => 0 },
  permissionBridge: { pendingCount: () => 0 },
  sources: { onHookEvent: (e) => events.push(e), status: () => ({}), hooksInstalled: () => false },
});
after(() => {
  for (const socket of hub.wss.clients) socket.terminate();
  server.close();
  fs.rmSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true, force: true });
});

const FOREIGN = ['https://evil.example', 'http://localhost.evil.example', 'null'];
const LOCAL = [undefined, `http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`];

function connects(origin) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, origin ? { origin } : {});
    ws.on('open', () => { ws.close(); resolve(true); });
    ws.on('error', () => resolve(false));
  });
}

async function post(url, origin) {
  const res = await fetch(`http://127.0.0.1:${PORT}${url}`, {
    method: 'POST',
    headers: origin ? { Origin: origin } : {},
    body: '{}',
  });
  return res.status;
}

test('websocket from a web page is refused', async () => {
  for (const origin of FOREIGN) assert.equal(await connects(origin), false, origin);
});

test('websocket from a local client is accepted', async () => {
  for (const origin of LOCAL) assert.equal(await connects(origin), true, String(origin));
});

test('POST from a web page is refused before it does anything', async () => {
  for (const origin of FOREIGN) {
    assert.equal(await post('/hook/Stop', origin), 403, origin);
    assert.equal(await post('/api/hooks/install', origin), 403, origin);
  }
  assert.deepEqual(events, []);
  assert.deepEqual(fs.readdirSync(process.env.CLAUDE_CONFIG_DIR), []);
});

test('POST from a local client still works', async () => {
  for (const origin of LOCAL) assert.equal(await post('/hook/Stop', origin), 200, String(origin));
});
