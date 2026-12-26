import { mountUI } from './ui.js';
import { createEngine } from '../engine/index.js';
import { openSettings, getCreds, saveCreds } from './settings.js';
import { getAuto, autoLogin } from './autologin.js';
import { restoreIfFresh, startAutoSync } from './cloud.js';
import { loadSnapshot } from './snapshot.js';
import { notify, alertFor, notifyOn, setNotify, ensurePermission, scheduleAlerts, dailyTimes, monthlyTimes, testAlert } from './notify.js';
import { planMode } from './night.js'; import { isHoliday } from '../engine/index.js';

const q = location.search;
const root = document.getElementById('app');
const dayOff = (t) => { const d = new Date(t + 19800000).getUTCDay(); return d === 0 || d === 6 || isHoliday(t); };
let remSig = null; // alerts are set again whenever the plan, the choice of plan or the bell changes, and once a day
function reminders() {
  const rd = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, daily = planMode() === 'daily', p = rd(daily ? 'sep.nightPlan' : 'sep.rotation'); if (!p?.day) return;
  const on = notifyOn(), k = [on, daily, p.day, p.hold?.length, p.in?.length, new Date().toDateString()].join(); if (k === remSig) return; remSig = k; scheduleAlerts(!on ? [] : daily ? dailyTimes(Date.now(), p, dayOff) : monthlyTimes(Date.now(), p, dayOff));
}
const bell = { get: notifyOn, toggle: async () => { const on = !notifyOn(); setNotify(on); if (on) await ensurePermission(); reminders(); } };
const run = (engine) => { engine.onEvent?.((e) => notify(...alertFor(e))); if (notifyOn()) ensurePermission(); mountUI(root, engine, { onConnect: openSettings, bell, onPlan: reminders, testAlert }); engine.start(); setTimeout(reminders, 8000); setInterval(reminders, 60000); document.addEventListener('visibilitychange', () => { if (!document.hidden) engine.kick?.(); }); if (q.includes('settings')) openSettings(); };
const REMOTE = 'https://github.com/boom-ai/swingedgepro/releases/download/data/'; // nightly data; bundled data/ is the offline fallback
const creds = getCreds;

// IST calendar day of a timestamp: mStock tokens die at the end of the day.
const istDay = (t) => new Date(t + 19800000).toISOString().slice(0, 10);
const istMin = (t) => { const d = new Date(t + 19800000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const stale = (c) => !c?.accessToken || istDay(c.savedAt || 0) !== istDay(Date.now());
const toast = (msg) => { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), 6000); };
let relogging = false, lastRelogin = 0;
async function relogin(why) { // fetch a fresh token with the stored auto-login, then restart with it
  const a = await getAuto(); if (!a || relogging || Date.now() - lastRelogin < 10 * 60000) return false;
  relogging = true; lastRelogin = Date.now();
  try { saveCreds(a.apiKey, await autoLogin(a)); return true; } catch (e) { toast('Auto-login failed: ' + e.message); return false; } finally { relogging = false; }
}

async function boot() {
  if (q.includes('mock')) { const m = await import('./demo-engine.js'); return run(m.createDemoEngine()); }
  // Fresh install: pull the learning/history saved in the repo before the engine starts (capped at 8 s so a slow network never blocks the app).
  const restored = await Promise.race([restoreIfFresh().catch(() => null), new Promise((r) => setTimeout(() => r(null), 8000))]);
  if (restored) setTimeout(() => toast('Restored from cloud: ' + restored), 1500);
  startAutoSync();
  if (stale(getCreds())) await relogin('morning');
  const c = getCreds();
  try { if (!localStorage.getItem('sep.unprovenOff1')) { localStorage.setItem('sep.showUnproven', 'false'); localStorage.setItem('sep.unprovenOff1', '1'); } } catch {} // 2026-12-22: switch the losing intraday/option picks off once for everyone; the user can still turn them back on
  run(createEngine({ mode: q.includes('demo') ? 'demo' : 'live', dataBases: [REMOTE, 'data/'], provider: q.includes('demo') ? undefined : loadSnapshot,
    creds: c ? { ...c, onAuthError: async () => { if (await relogin('rejected')) location.reload(); } } : undefined }));
  // App left open overnight: renew once the new trading day starts (from 08:00 IST).
  setInterval(async () => { if (stale(getCreds()) && istMin(Date.now()) >= 480 && await relogin('new day')) location.reload(); }, 60000);
}
boot();
