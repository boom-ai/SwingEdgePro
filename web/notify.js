// Target / stop-loss alerts. Native Android notifications via Capacitor; browser Notification API as a fallback.
import { LocalNotifications } from '@capacitor/local-notifications';
const KEY = 'sep.notify', CH = 'hits';
const native = () => !!globalThis.Capacitor?.isNativePlatform?.();
export const notifyOn = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };
export const setNotify = (on) => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch {} };
let ready = false, seq = Math.floor(Date.now() / 1000) % 100000;
export async function ensurePermission() {
  try {
    if (native()) {
      let p = await LocalNotifications.checkPermissions(); if (p.display !== 'granted') p = await LocalNotifications.requestPermissions();
      if (p.display === 'granted' && !ready) { await LocalNotifications.createChannel({ id: CH, name: 'Target & stop alerts', importance: 5, vibration: true }); ready = true; }
      return p.display === 'granted';
    }
    if ('Notification' in globalThis) { if (Notification.permission === 'default') await Notification.requestPermission(); return Notification.permission === 'granted'; }
  } catch { /* permission APIs unavailable */ }
  return false;
}
export async function notify(title, body) {
  if (!notifyOn()) return;
  try {
    if (native()) { await ensurePermission(); await LocalNotifications.schedule({ notifications: [{ id: ++seq, title, body, channelId: CH }] }); }
    else if ('Notification' in globalThis && Notification.permission === 'granted') new Notification(title, { body });
  } catch { /* never let an alert failure break the app */ }
}
// Two reminders on every trading day for the daily plan, set for the next days each time the app opens, so they come even when it is closed.
const DAILY = 910000;
export function dailyTimes(now, isOff, skipFirstMorning, days = 6) { // [time, 'am' | 'pm'] in India time
  const out = [], d0 = Math.floor((now + 19800000) / 864e5) * 864e5 - 19800000; for (let i = 0, k = 0; k < days && i < 16; i++) { const d = d0 + i * 864e5; if (isOff(d + 432e5)) continue; const am = d + 530 * 60e3, pm = d + 915 * 60e3; if (pm <= now) continue; if (am > now && !(k === 0 && skipFirstMorning)) out.push([am, 'am']); out.push([pm, 'pm']); k++; } return out;
}
export async function scheduleDaily(on, isOff, skipFirstMorning) {
  if (!native()) return; try {
    await LocalNotifications.cancel({ notifications: Array.from({ length: 20 }, (_, i) => ({ id: DAILY + i })) }); if (!on || !notifyOn() || !(await ensurePermission())) return;
    await LocalNotifications.schedule({ notifications: dailyTimes(Date.now(), isOff, skipFirstMorning).map(([at, k], i) => ({ id: DAILY + i, channelId: CH, schedule: { at: new Date(at), allowWhileIdle: true }, ...(k === 'am' ? { title: 'Daily plan: morning sell orders', body: 'Place the limit orders between 9:00 and 9:05 am. The list is in the app.' } : { title: 'Daily plan: buy back at 3:20 pm', body: 'Market orders between 3:20 and 3:25 pm. Open the app for the list.' }) })) });
  } catch { /* reminders are a convenience: never break the app */ }
}
export function alertFor(e) {
  if (e.type === 'NEW') return [`Big-drop day: ${e.list.length} stock${e.list.length > 1 ? 's' : ''} to buy, paper first`, e.list.map(x => `${x.symbol} limit ₹${x.buy.toFixed(2)}`).join(', ') + '. Sell by 3 pm.'];
  const pct = e.buy ? ((e.price - e.buy) / e.buy) * 100 : 0, kind = e.kind === 'INTRADAY' ? 'Intraday' : e.kind === 'FNO' ? 'Option' : e.kind === 'DIP' ? 'Big-drop day' : 'Swing';
  const sign = pct >= 0 ? '+' : '';
  if (e.type === 'STOP' && pct > 0) return [`${e.symbol} hit trailing stop`, `${kind} · ₹${e.price.toFixed(2)} (bought ₹${e.buy.toFixed(2)}, ${sign}${pct.toFixed(1)}%). Profit locked, exit now.`];
  return e.type === 'TARGET'
    ? [`${e.symbol} hit target`, `${kind} · ₹${e.price.toFixed(2)} (bought ₹${e.buy.toFixed(2)}, ${sign}${pct.toFixed(1)}%). Book profit.`]
    : [`${e.symbol} hit stop loss`, `${kind} · ₹${e.price.toFixed(2)} (bought ₹${e.buy.toFixed(2)}, ${sign}${pct.toFixed(1)}%). Exit now.`];
}
