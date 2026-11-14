// localStorage that never throws: private mode, full quota or blocked storage just means nothing is remembered.
export function readJson(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; }
}
export function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
}
export function readText(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
export function writeText(key, value) {
  try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
}
export function removeKey(key) {
  try { localStorage.removeItem(key); } catch (e) { /* nothing stored */ }
}
