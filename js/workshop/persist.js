// Keeps the current work in this browser (IndexedDB). Every call fails soft: no storage just means no autosave.
import { toBlob, fromBlob } from './image.js';

const DB = 'pixel-workshop', STORE = 'state', KEY = 'current';
function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode), s = t.objectStore(STORE), req = fn(s);
    t.oncomplete = () => { res(req && req.result); db.close(); }; t.onerror = () => { rej(t.error); db.close(); };
  });
}

export async function save(state) {
  try {
    const frames = await Promise.all(state.frames.map(async (f) => ({ orig: await toBlob(f.orig), cur: await toBlob(f.cur), engine: f.engine || null })));
    await tx('readwrite', (s) => s.put({ v: 1, name: state.name, fps: state.fps, frames, savedAt: Date.now() }, KEY));
    return true;
  } catch (e) { return false; }
}
export async function load() {
  try {
    const d = await tx('readonly', (s) => s.get(KEY));
    if (!d || !d.frames || !d.frames.length) return null;
    const frames = await Promise.all(d.frames.map(async (f) => ({ orig: await fromBlob(f.orig), cur: await fromBlob(f.cur), engine: f.engine, undo: [], redo: [] })));
    return { name: d.name, fps: d.fps, frames, savedAt: d.savedAt };
  } catch (e) { return null; }
}
export async function clear() { try { await tx('readwrite', (s) => s.delete(KEY)); } catch (e) { /* nothing stored */ } }
