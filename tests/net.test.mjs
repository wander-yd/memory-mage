import test from 'node:test';
import assert from 'node:assert/strict';
import { hostRoom, joinRoom, parseInvite } from '../js/rune/net.js';
import { t } from '../js/shared/i18n.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test('a room code is found in a link, a message or untidy typing', () => {
  for (const s of ['AB3DE', ' ab3de', '房间码：AB3DE', 'https://x.app/?room=ab3de', 'play! https://x.app/?dev&room=AB3DE&y=1']) assert.equal(parseInvite(s), 'AB3DE');
  assert.equal(parseInvite(null), '');
});

test('local room: a third player hears it is full, and the seat reopens after the guest leaves', async () => {
  const room = await hostRoom('local'), links = [];
  room.onLink((l) => links.push(l));
  const guest = await joinRoom(room.code, 'local');
  await assert.rejects(joinRoom(room.code, 'local'), (e) => e.message === t('room.full'));
  guest.close(); await tick(20);
  const back = await joinRoom(room.code, 'local');
  assert.equal(links.length, 2); assert.equal(links[0].closed, true); assert.equal(back.closed, false);
  room.close(); back.close();
});

/** A stand-in for PeerJS that lets the test drop the matchmaking connection. */
test('online room: a dropped matchmaking connection is reported and retried under the same code', async () => {
  const peers = [];
  globalThis.window = { Peer: class {
    constructor(id) { this.id = id; this.on_ = {}; this.reconnects = 0; peers.push(this); setTimeout(() => this.emit('open')); }
    on(e, f) { this.on_[e] = f; } emit(e, v) { this.on_[e]?.(v); }
    reconnect() { this.reconnects++; this.disconnected = false; this.emit('open'); }
    destroy() { this.destroyed = true; }
  } };
  const room = await hostRoom('peer'), seen = [], p = peers[0];
  room.onStatus((ok) => seen.push(ok));
  p.disconnected = true; p.emit('error', { type: 'network' }); p.emit('disconnected');
  assert.deepEqual(seen, [false]);
  await tick(1100);
  assert.deepEqual(seen, [false, true]); assert.equal(p.reconnects, 1); assert.equal(peers.length, 1);
  room.close(); p.emit('disconnected'); await tick(1100);
  assert.equal(p.reconnects, 1);
  delete globalThis.window;
});
