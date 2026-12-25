import { localizedError } from '../shared/i18n.js';
// Peer-to-peer transport. A "Link" is { send(obj), onMessage(fn), onClose(fn), close() }.
// Two interchangeable ways to build one:
//   mode 'peer'  WebRTC through PeerJS (free public signalling broker; game data then flows directly between browsers)
//   mode 'local' BroadcastChannel, for two tabs of the same browser (testing / playing on one machine)
// The game never talks to PeerJS directly, so either can be swapped without touching game logic.

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';      // no look-alike characters
export const makeCode = () => Array.from({ length: 5 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
export const normalizeCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
/** The room code in whatever was typed or pasted: the code itself, an invite link, or a message around either. */
export const parseInvite = (s) => {
  const text = String(s || '');
  return normalizeCode(/[?&]room=([A-Za-z0-9]{5})(?![A-Za-z0-9])/.exec(text)?.[1] ?? text);
};
const peerId = (code) => `mmage-${code}`;

/** Why a link closed, kept so the end screen can say what happened: 'closed' | 'timeout' | 'error:<type>' | 'send-failed' | 'local'. */
function makeLink(raw) {
  const L = { handlers: [], closers: [], closed: false };
  const finish = (reason, notifyRaw) => {
    if (L.closed) return; L.closed = true; link.reason = reason;
    if (notifyRaw) { try { raw.close(); } catch { /* already gone */ } }
    L.closers.forEach((f) => f(reason));
  };
  const link = {
    reason: null,
    send(obj) { if (!L.closed) { try { raw.send(obj); } catch { finish('send-failed', true); } } },
    onMessage(fn) { L.handlers.push(fn); }, onClose(fn) { L.closers.push(fn); },
    close(reason = 'local') { finish(reason, true); },
    _deliver(data) { if (!L.closed) L.handlers.forEach((f) => f(data)); },
    _remoteClosed(reason = 'closed') { finish(reason, false); },
    get closed() { return L.closed; },
  };
  return link;
}

/** setInterval that keeps its pace when the tab is in the background: browsers slow page timers in hidden tabs
 *  (to about once a minute after a few minutes), but not timers in a worker. Returns a stop function. */
export function steadyInterval(ms, fn) {
  try {
    const src = 'let t;onmessage=(e)=>{clearInterval(t);if(e.data>0)t=setInterval(()=>postMessage(0),e.data)}';
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    const w = new Worker(url); URL.revokeObjectURL(url);
    w.onmessage = () => fn(); w.postMessage(ms);
    return () => w.terminate();
  } catch {
    const t = setInterval(fn, ms); return () => clearInterval(t);
  }
}

/** Ping both ways; if the other side goes quiet, close the link so the match can end instead of hanging. */
export function withHeartbeat(link, { intervalMs = 2000, timeoutMs = 20000, extra = () => ({}) } = {}) {
  let last = Date.now();
  const stop = steadyInterval(intervalMs, () => {
    if (link.closed) { stop(); return; }
    link.send({ t: 'PING', vis: typeof document !== 'undefined' ? document.visibilityState : 'visible', ...extra() });
    if (Date.now() - last > timeoutMs) link.close('timeout');
  });
  link.onClose(() => stop());
  return {
    send: (o) => link.send(o), close: (r) => link.close(r), onClose: (fn) => link.onClose(fn),
    get closed() { return link.closed; }, get reason() { return link.reason; }, timeoutMs,
    /** How long since anything at all arrived from the other side. */
    get quietMs() { return Date.now() - last; },                    // a getter, so it stays live
    onMessage(fn) { link.onMessage((m) => { last = Date.now(); fn(m, !!(m && m.t === 'PING')); }); },
  };

}

/** Guest-side clock: host timestamps are converted to local time (offset = smallest observed local − host difference ≈ latency-free). */
export function makeClock() {
  let offset = null;
  return { observe(hostNow) { if (typeof hostNow !== 'number') return; const o = Date.now() - hostNow; if (offset === null || o < offset) offset = o; },
    toLocal: (hostTime) => hostTime + (offset ?? 0) };
}

// ---------------------------------------------------------------- PeerJS
function peerHost() {
  return new Promise((resolve, reject) => {
    if (!window.Peer) { reject(localizedError("net.library")); return; }
    let tries = 0;
    const open = () => {
      const code = makeCode(), peer = new window.Peer(peerId(code));
      let guest = null, linkCb = () => {}, statusCb = () => {}, opened = false, closed = false, retry = 0;
      peer.on('open', () => {
        retry = 0; statusCb(true);                        // also fires after a reconnect
        if (opened) return;
        opened = true;
        resolve({
          code, onLink(fn) { linkCb = fn; }, onStatus(fn) { statusCb = fn; },
          close() { closed = true; try { peer.destroy(); } catch { /* ignore */ } },
        });
      });
      // The matchmaking server forgets the code when this connection drops (sleep, Wi-Fi change), so nobody could join.
      // Reconnect under the same code; a game already running is not affected either way.
      peer.on('disconnected', () => {
        if (!opened || closed) return;
        statusCb(false);
        setTimeout(() => { if (!closed && !peer.destroyed && peer.disconnected) peer.reconnect(); }, Math.min(10000, 1000 * 2 ** retry++));
      });
      peer.on('connection', (conn) => {
        if (guest && !guest.closed) {                                       // room is full: say so, then hang up
          conn.on('open', () => { conn.send({ type: 'ROOM_FULL' }); setTimeout(() => conn.close(), 1000); }); return;
        }
        const link = makeLink(conn); guest = link;
        conn.on('data', (d) => link._deliver(d)); conn.on('close', () => link._remoteClosed('closed')); conn.on('error', (e) => link._remoteClosed('error:' + (e?.type || 'unknown')));
        if (conn.open) linkCb(link); else conn.on('open', () => linkCb(link));
      });
      peer.on('error', (e) => {
        if (opened) return;                               // 'disconnected' above handles it
        if (e.type === 'unavailable-id' && ++tries < 6) { try { peer.destroy(); } catch { /* ignore */ } open(); return; }
        reject(e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error'
          ? localizedError('net.server') : localizedError('net.error', { type: e.type }));
      });
    };
    open();
  });
}
function peerJoin(code) {
  return new Promise((resolve, reject) => {
    if (!window.Peer) { reject(localizedError("net.library")); return; }
    const peer = new window.Peer(), timer = setTimeout(() => { try { peer.destroy(); } catch { /* ignore */ } reject(localizedError("net.timeout")); }, 15000);
    peer.on('error', (e) => { clearTimeout(timer); reject(e.type === 'peer-unavailable' ? localizedError('net.noRoom') : localizedError('net.error', { type: e.type })); });
    peer.on('open', () => {
      const conn = peer.connect(peerId(code), { reliable: true }), link = makeLink(conn);
      conn.on('data', (d) => link._deliver(d)); conn.on('close', () => link._remoteClosed('closed')); conn.on('error', (e) => link._remoteClosed('error:' + (e?.type || 'unknown')));
      conn.on('open', () => { clearTimeout(timer); resolve(link); });
    });
  });
}

// ---------------------------------------------------------------- BroadcastChannel (same browser)
const uid = () => Math.random().toString(36).slice(2);
function localHost() {
  const code = makeCode(), bc = new BroadcastChannel(`mmage-local-${code}`), me = uid();
  let guestId = null, linkCb = () => {}, link = null;
  bc.onmessage = ({ data }) => {
    if (data.k === 'hello' && (!guestId || link.closed) && data.from !== guestId) {
      guestId = data.from;
      link = makeLink({ send: (d) => bc.postMessage({ k: 'msg', from: me, to: guestId, data: d }),
        close: () => bc.postMessage({ k: 'bye', from: me, to: guestId }) });
      bc.postMessage({ k: 'welcome', from: me, to: guestId }); linkCb(link);
    } else if (data.k === 'hello' && data.from !== guestId) bc.postMessage({ k: 'full', from: me, to: data.from });
    else if (data.k === 'msg' && data.to === me && data.from === guestId) link._deliver(data.data);
    else if (data.k === 'bye' && data.to === me && data.from === guestId) link._remoteClosed('closed');
  };
  return Promise.resolve({ code, onLink(fn) { linkCb = fn; }, onStatus() {}, close() { bc.close(); } });
}
function localJoin(code) {
  return new Promise((resolve, reject) => {
    const bc = new BroadcastChannel(`mmage-local-${code}`), me = uid();
    let hostId = null, link = null;
    const hello = () => bc.postMessage({ k: 'hello', from: me });
    const timer = setTimeout(() => { clearInterval(retry); bc.close(); reject(localizedError("net.noLocalRoom")); }, 4000);
    const retry = setInterval(hello, 400);
    bc.onmessage = ({ data }) => {
      if (data.k === 'welcome' && data.to === me && !hostId) {
        hostId = data.from; clearTimeout(timer); clearInterval(retry);
        link = makeLink({ send: (d) => bc.postMessage({ k: 'msg', from: me, to: hostId, data: d }),
          close: () => { bc.postMessage({ k: 'bye', from: me, to: hostId }); bc.close(); } });
        resolve(link);
      } else if (data.k === 'full' && data.to === me && !hostId) {
        clearTimeout(timer); clearInterval(retry); bc.close(); reject(localizedError('room.full'));
      } else if (link && data.k === 'msg' && data.to === me && data.from === hostId) link._deliver(data.data);
      else if (link && data.k === 'bye' && data.to === me && data.from === hostId) { bc.close(); link._remoteClosed('closed'); }
    };
    hello();
  });
}

/** Create a room. Resolves { code, onLink(fn), onStatus(fn), close() }: onLink gets each Guest's Link, onStatus gets
 *  false when the code stops working (matchmaking connection lost, reconnecting) and true when it works again. */
export const hostRoom = (mode = 'peer') => (mode === 'local' ? localHost() : peerHost());
/** Join a room by code. Resolves the Link to the Host. */
export const joinRoom = (code, mode = 'peer') => (mode === 'local' ? localJoin(code) : peerJoin(code));

