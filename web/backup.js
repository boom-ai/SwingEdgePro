// Backup / restore of everything the app has learned and recorded on this phone: intraday + swing learning, history (P/L), open picks, settings.
// Never included: API key, access token, auto-login password/TOTP key.
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
const TAG = 'SwingEdgePro-backup', EXCLUDE = new Set(['sep.creds', 'sep.feedError', 'sep.lastBackup', 'sep.cloudHash', 'sep.lastSync', 'sep.lastSyncErr', 'sep.showUnproven', 'sep.unprovenOff1']);
const native = () => !!globalThis.Capacitor?.isNativePlatform?.();
export function snapshot() {
  const data = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith('sep.') && !EXCLUDE.has(k)) data[k] = localStorage.getItem(k); }
  return { app: TAG, v: 1, at: new Date().toISOString(), data };
}
export function summary(b) {
  const j = (k) => { try { return JSON.parse(b.data[k]); } catch { return null; } };
  const h = j('sep.history') ?? [], ib = j('sep.brain.INTRADAY'), sb = j('sep.brain.SWING');
  return `${h.length} past picks · intraday model ${ib?.champion?.n ?? 0} trades learned · swing model ${sb?.champion?.n ?? 0}`;
}
export async function saveBackup() {
  const b = snapshot(), name = `swingedge-backup-${b.at.slice(0, 10)}.json`, text = JSON.stringify(b);
  if (native()) {
    const w = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
    await Share.share({ title: 'SwingEdge Pro backup', text: 'Keep this file to restore your SwingEdge Pro learning and history.', files: [w.uri], dialogTitle: 'Save backup to…' });
  } else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); }
  return summary(b);
}
// Restore: history is merged by pick id (nothing already on this phone is lost); learning and settings come from the backup.
export function restoreBackup(text) {
  let b; try { b = JSON.parse(text); } catch { throw new Error('That file is not a SwingEdge Pro backup.'); }
  if (b?.app !== TAG || typeof b.data !== 'object') throw new Error('That file is not a SwingEdge Pro backup.');
  const cur = (() => { try { return JSON.parse(localStorage.getItem('sep.history')) ?? []; } catch { return []; } })();
  for (const [k, v] of Object.entries(b.data)) {
    if (!k.startsWith('sep.') || EXCLUDE.has(k) || typeof v !== 'string') continue;
    if (k === 'sep.history') { const seen = new Set(cur.map((x) => x.id)), add = (JSON.parse(v) ?? []).filter((x) => !seen.has(x.id)); localStorage.setItem(k, JSON.stringify([...cur, ...add].sort((a, c) => (a.exitedAt ?? 0) - (c.exitedAt ?? 0)).slice(-400))); continue; }
    if (k === 'sep.picks' && localStorage.getItem(k) && JSON.parse(localStorage.getItem(k)).length) continue; // keep today's live picks
    localStorage.setItem(k, v);
  }
  return summary(b);
}
