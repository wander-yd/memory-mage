// Peer-to-peer transport. A "Link" is { send(obj), onMessage(fn), onClose(fn), close() }.
// Two interchangeable ways to build one:
//   mode 'peer'  WebRTC through PeerJS (free public signalling broker; game data then flows directly between browsers)
//   mode 'local' BroadcastChannel, for two tabs of the same browser (testing / playing on one machine)
// The game never talks to PeerJS directly, so either can be swapped without touching game logic.

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';      // no look-alike characters
export const makeCode = () => Array.from({ length: 5 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
export const normalizeCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
const peerId = (code) => `mmage-${code}`;

function makeLink(raw) {
  const L = { handlers: [], closers: [], closed: false };
  const link = {
    send(obj) { if (!L.closed) { try { raw.send(obj); } catch { link.close(); } } },
    onMessage(fn) { L.handlers.push(fn); }, onClose(fn) { L.closers.push(fn); },
    close() { if (L.closed) return; L.closed = true; try { raw.close(); } catch { /* already gone */ } L.closers.forEach((f) => f()); },
    _deliver(data) { if (!L.closed) L.handlers.forEach((f) => f(data)); },
    _remoteClosed() { if (!L.closed) { L.closed = true; L.closers.forEach((f) => f()); } },
    get closed() { return L.closed; },
  };
  return link;
}

/** Ping both ways; if the other side goes quiet, close the link so the match can end instead of hanging. */
export function withHeartbeat(link, { intervalMs = 2000, timeoutMs = 7000, extra = () => ({}) } = {}) {
  let last = Date.now();
  const timer = setInterval(() => {
    if (link.closed) { clearInterval(timer); return; }
    link.send({ t: 'PING', ...extra() });
    if (Date.now() - last > timeoutMs) link.close();
  }, intervalMs);
  link.onClose(() => clearInterval(timer));
  return {
    send: (o) => link.send(o), close: () => link.close(), onClose: (fn) => link.onClose(fn),
    get closed() { return link.closed; },                    // a getter, so it stays live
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
    if (!window.Peer) { reject(new Error('联机库没有加载（vendor/peerjs）')); return; }
    let tries = 0;
    const open = () => {
      const code = makeCode(), peer = new window.Peer(peerId(code));
      let guest = null, linkCb = () => {};
      peer.on('open', () => resolve({
        code, onLink(fn) { linkCb = fn; },
        close() { try { peer.destroy(); } catch { /* ignore */ } },
      }));
      peer.on('connection', (conn) => {
        if (guest && !guest.closed) { conn.on('open', () => conn.close()); return; }       // room is full
        const link = makeLink(conn); guest = link;
        conn.on('data', (d) => link._deliver(d)); conn.on('close', () => link._remoteClosed()); conn.on('error', () => link._remoteClosed());
        if (conn.open) linkCb(link); else conn.on('open', () => linkCb(link));
      });
      peer.on('error', (e) => {
        if (e.type === 'unavailable-id' && ++tries < 6) { try { peer.destroy(); } catch { /* ignore */ } open(); return; }
        reject(new Error(e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error'
          ? '连不上联机服务器（PeerJS），请检查网络' : `联机出错：${e.type}`));
      });
    };
    open();
  });
}
function peerJoin(code) {
  return new Promise((resolve, reject) => {
    if (!window.Peer) { reject(new Error('联机库没有加载（vendor/peerjs）')); return; }
    const peer = new window.Peer(), timer = setTimeout(() => { try { peer.destroy(); } catch { /* ignore */ } reject(new Error('连接超时：房间码不对，或对方网络无法直连')); }, 15000);
    peer.on('error', (e) => { clearTimeout(timer); reject(new Error(e.type === 'peer-unavailable' ? '找不到这个房间，请检查房间码' : `联机出错：${e.type}`)); });
    peer.on('open', () => {
      const conn = peer.connect(peerId(code), { reliable: true }), link = makeLink(conn);
      conn.on('data', (d) => link._deliver(d)); conn.on('close', () => link._remoteClosed()); conn.on('error', () => link._remoteClosed());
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
    if (data.k === 'hello' && !guestId) {
      guestId = data.from;
      link = makeLink({ send: (d) => bc.postMessage({ k: 'msg', from: me, to: guestId, data: d }),
        close: () => bc.postMessage({ k: 'bye', from: me, to: guestId }) });
      bc.postMessage({ k: 'welcome', from: me, to: guestId }); linkCb(link);
    } else if (data.k === 'msg' && data.to === me && data.from === guestId) link._deliver(data.data);
    else if (data.k === 'bye' && data.to === me && data.from === guestId) link._remoteClosed();
  };
  return Promise.resolve({ code, onLink(fn) { linkCb = fn; }, close() { bc.close(); } });
}
function localJoin(code) {
  return new Promise((resolve, reject) => {
    const bc = new BroadcastChannel(`mmage-local-${code}`), me = uid();
    let hostId = null, link = null;
    const hello = () => bc.postMessage({ k: 'hello', from: me });
    const timer = setTimeout(() => { clearInterval(retry); bc.close(); reject(new Error('找不到这个房间（需要在同一浏览器的另一个标签页里创建）')); }, 4000);
    const retry = setInterval(hello, 400);
    bc.onmessage = ({ data }) => {
      if (data.k === 'welcome' && data.to === me && !hostId) {
        hostId = data.from; clearTimeout(timer); clearInterval(retry);
        link = makeLink({ send: (d) => bc.postMessage({ k: 'msg', from: me, to: hostId, data: d }),
          close: () => bc.postMessage({ k: 'bye', from: me, to: hostId }) });
        resolve(link);
      } else if (link && data.k === 'msg' && data.to === me && data.from === hostId) link._deliver(data.data);
      else if (link && data.k === 'bye' && data.to === me && data.from === hostId) link._remoteClosed();
    };
    hello();
  });
}

/** Create a room. Resolves { code, onLink(fn), close() }; fn receives the Guest's Link. */
export const hostRoom = (mode = 'peer') => (mode === 'local' ? localHost() : peerHost());
/** Join a room by code. Resolves the Link to the Host. */
export const joinRoom = (code, mode = 'peer') => (mode === 'local' ? localJoin(code) : peerJoin(code));
