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
export function alertFor(e) {
  if (e.type === 'NEW') return [`Big-drop day: ${e.list.length} stock${e.list.length > 1 ? 's' : ''} to buy, paper first`, e.list.map(x => `${x.symbol} limit ₹${x.buy.toFixed(2)}`).join(', ') + '. Sell by 3:15 pm.'];
  const pct = e.buy ? ((e.price - e.buy) / e.buy) * 100 : 0, kind = e.kind === 'INTRADAY' ? 'Intraday' : e.kind === 'FNO' ? 'Option' : e.kind === 'DIP' ? 'Big-drop day' : 'Swing';
  const sign = pct >= 0 ? '+' : '';
  if (e.type === 'STOP' && pct > 0) return [`${e.symbol} hit trailing stop`, `${kind} · ₹${e.price.toFixed(2)} (bought ₹${e.buy.toFixed(2)}, ${sign}${pct.toFixed(1)}%). Profit locked, exit now.`];
  return e.type === 'TARGET'
    ? [`${e.symbol} hit target`, `${kind} · ₹${e.price.toFixed(2)} (bought ₹${e.buy.toFixed(2)}, ${sign}${pct.toFixed(1)}%). Book profit.`]
    : [`${e.symbol} hit stop loss`, `${kind} · ₹${e.price.toFixed(2)} (bought ₹${e.buy.toFixed(2)}, ${sign}${pct.toFixed(1)}%). Exit now.`];
}
