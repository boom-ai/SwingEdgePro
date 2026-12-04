// Cloud sync to the GitHub repo (state/phone.json): learning (intraday, F&O, swing), history/P-L and settings. Never credentials.
// Reading is public (raw.githubusercontent.com), so a fresh install restores with no setup. Writing needs a fine-grained GitHub token,
// entered once and kept in Android Keystore storage; it is never put in the APK, which anyone can download from the public repo.
import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { snapshot, restoreBackup } from './backup.js';
const OWNER = 'boom-ai', REPO = 'swingedgepro', PATH = 'state/phone.json', TK = 'sep.ghtoken';
const RAW = `https://raw.githubusercontent.com/${OWNER}/${REPO}/main/${PATH}`, API = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${PATH}`;
const native = () => !!globalThis.Capacitor?.isNativePlatform?.();
export async function getToken() { if (!native()) return null; try { const v = await SecureStorage.get(TK); return typeof v === 'string' && v ? v : null; } catch { return null; } }
export async function setToken(t) { await SecureStorage.set(TK, t.trim()); }
export async function clearToken() { try { await SecureStorage.remove(TK); } catch {} }
const gh = (token) => ({ Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: 'Bearer ' + token } : {}) });
async function fetchRemote(token) {
  try { const r = await fetch(RAW + '?t=' + Date.now(), { cache: 'no-store' }); if (r.ok) return await r.text(); } catch {}
  if (token) { try { const r = await fetch(API, { headers: { ...gh(token), Accept: 'application/vnd.github.raw' } }); if (r.ok) return await r.text(); } catch {} } // private repo
  try { const r = await fetch('data/phone.json'); if (r.ok) return await r.text(); } catch {} // copy bundled into the APK at build time
  return null;
}
const isFresh = () => !localStorage.getItem('sep.history') && !localStorage.getItem('sep.brain.INTRADAY') && !localStorage.getItem('sep.brain.FNO_CE');
// First launch (or after clearing data): pull everything the app had learned. Returns a summary string or null.
export async function restoreIfFresh() {
  if (!isFresh()) return null; const text = await fetchRemote(await getToken()); if (!text) return null;
  try { return restoreBackup(text); } catch { return null; }
}
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const b64 = (s) => btoa(unescape(encodeURIComponent(s)));
let busy = false;
// Upload when something changed. Commit message carries [skip ci] so a sync never triggers an APK build.
export async function upload({ force = false, token: tk } = {}) {
  const token = tk ?? (await getToken()); if (!token || busy) return { skipped: true };
  const b = snapshot(), body = JSON.stringify(b), h = hash(JSON.stringify(b.data));
  if (!force && h === localStorage.getItem('sep.cloudHash')) return { skipped: true };
  busy = true;
  try {
    let sha; const g = await fetch(API, { headers: gh(token) });
    if (g.status === 401 || g.status === 403) throw new Error('GitHub rejected the token (needs Contents: Read and write on SwingEdgePro).');
    if (g.ok) sha = (await g.json()).sha;
    const p = await fetch(API, { method: 'PUT', headers: { ...gh(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'state: phone learning sync [skip ci]', content: b64(body), branch: 'main', ...(sha ? { sha } : {}) }) });
    if (!p.ok) { let m = ''; try { m = (await p.json()).message; } catch {} throw new Error(`GitHub ${p.status}${m ? ': ' + m : ''}`); }
    localStorage.setItem('sep.cloudHash', h); localStorage.setItem('sep.lastSync', String(Date.now())); localStorage.removeItem('sep.lastSyncErr'); return { ok: true };
  } catch (e) { localStorage.setItem('sep.lastSyncErr', String(e?.message || e)); throw e; } finally { busy = false; }
}
// Background: every 10 minutes, and whenever the app goes to the background.
export function startAutoSync() {
  const go = () => upload().catch(() => {});
  setInterval(go, 10 * 60e3); document.addEventListener('visibilitychange', () => { if (document.hidden) go(); }); setTimeout(go, 30e3);
}
