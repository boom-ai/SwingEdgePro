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
// Spoken alerts at the order times, set for the next days each time the app opens, so they come even when it is closed. Channels and voices: MainActivity.java, res/raw.
const DAILY = 910000, HM = (h, m) => (h * 60 + m) * 60e3;
export const SAY = {
  ready: ['mStock: get ready', 'Order time is in 10 minutes. Open the app for the list.'], sell: ['mStock: time to sell', 'Place the limit sell orders now, before 9:05 am. The list is in the app.'],
  cancel: ['mStock: cancel unsold orders', 'Cancel the sell orders that did not go through. Keep those shares today.'], buy: ['mStock: time to buy', 'Buy at market before 3:25 pm. Open the app first: it says which shares not to buy.'], trade: ['mStock: monthly review', 'Sell and buy what the Monthly plan shows today.'],
};
const sessions = (day, isOff) => { const out = []; for (let d = Date.parse(day + 'T00:00:00Z') - 19800000 + 864e5; out.length < 45; d += 864e5) if (!isOff(d + 432e5)) out.push(d); return out; }; // midnights (India) of the trading days after `day`
// Daily plan: [[time, kind]]. Shares are bought on day 1, held on day 2 and sold from day 3, so there is nothing to do before that except the first purchase.
export function dailyTimes(now, plan, isOff, days = 6) {
  const act = plan.hold?.some((h) => !h.fresh && !h.back), first = act ? 0 : plan.waiting || !plan.hold?.length ? 2 : 1, extra = plan.in?.length || plan.hold?.some((h) => h.back), out = []; let n = 0;
  for (const [i, d] of sessions(plan.day, isOff).entries()) { if (d + HM(15, 20) <= now) continue; if (n++ >= days) break; if (i >= first) out.push([d + HM(8, 50), 'ready'], [d + HM(9, 0), 'sell'], [d + HM(9, 12), 'cancel']); if (i >= first || (i === 0 && extra)) out.push([d + HM(15, 10), 'ready'], [d + HM(15, 20), 'buy']); }
  return out.filter((x) => x[0] > now);
}
// Monthly plan: the morning after the next review.
export function monthlyTimes(now, rot, isOff) { const due = rot.sell?.length || (rot.buy?.length && !rot.waiting), d = sessions(rot.day, isOff)[due ? 0 : rot.next]; return d == null ? [] : [[d + HM(9, 5), 'ready'], [d + HM(9, 15), 'trade']].filter((x) => x[0] > now); }
export async function scheduleAlerts(times) {
  if (!native()) return; try {
    await LocalNotifications.cancel({ notifications: Array.from({ length: 40 }, (_, i) => ({ id: DAILY + i })) }); if (!times.length || !notifyOn() || !(await ensurePermission())) return;
    await LocalNotifications.schedule({ notifications: times.slice(0, 39).map(([at, k], i) => ({ id: DAILY + i, channelId: 'mstock_' + k, title: SAY[k][0], body: SAY[k][1], schedule: { at: new Date(at), allowWhileIdle: true } })) });
  } catch { /* alerts are a convenience: never break the app */ }
}
export async function testAlert() { // rings in 5 seconds, so the screen can be locked first
  if (!native()) return false; try { if (!(await ensurePermission())) return false; await LocalNotifications.schedule({ notifications: [{ id: DAILY + 40, channelId: 'mstock_buy', title: 'mStock: test alert', body: 'This is how the buy alert sounds.', schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true } }] }); return true; } catch { return false; }
}
export function alertFor(e) {
  if (e.type === 'GAP') return [`Nifty gap option, on paper: ${e.name}`, `Nifty opened ${(e.g * 100).toFixed(1)}% ${e.g > 0 ? 'up' : 'down'}. Paper buy at ₹${e.buy.toFixed(2)}, sell at 3:20 pm. Do not use real money yet.`];
  if (e.type === 'TRIGGER') return [`${e.symbol}: trigger hit, on paper`, `${e.underlying} is at ₹${e.spot.toFixed(2)}. Buy ₹${e.buy.toFixed(2)}, not above ₹${e.maxBuy.toFixed(2)}. Target ₹${e.target.toFixed(2)}, stop ₹${e.stop.toFixed(2)}. Sell by 3 pm. 1 lot costs ₹${Math.round(e.buy * e.lot).toLocaleString('en-IN')} and loses about ₹${Math.round((e.buy - e.stop) * e.lot).toLocaleString('en-IN')} at the stop.`];
  if (e.type === 'CANCEL') return [`${e.symbol}: cancelled, do not buy`, `Reason: ${e.why}.`];
  if (e.type === 'NEW') return [`Big-drop day: ${e.list.length} stock${e.list.length > 1 ? 's' : ''} to buy, paper first`, e.list.map(x => `${x.symbol} limit ₹${x.buy.toFixed(2)}`).join(', ') + '. Sell by 3 pm.'];
  const pct = e.buy ? ((e.price - e.buy) / e.buy) * 100 : 0, kind = e.kind === 'INTRADAY' ? 'Intraday' : e.kind === 'FNO' ? 'Option' : e.kind === 'DIP' ? 'Big-drop day' : 'Swing';
  const sign = pct >= 0 ? '+' : '';
  if (e.type === 'STOP' && pct > 0) return [`${e.symbol} hit trailing stop`, `${kind} · ₹${e.price.toFixed(2)} (bought ₹${e.buy.toFixed(2)}, ${sign}${pct.toFixed(1)}%). Profit locked, exit now.`];
  return e.type === 'TARGET'
    ? [`${e.symbol} hit target`, `${kind} · ₹${e.price.toFixed(2)} (bought ₹${e.buy.toFixed(2)}, ${sign}${pct.toFixed(1)}%). Book profit.`]
    : [`${e.symbol} hit stop loss`, `${kind} · ₹${e.price.toFixed(2)} (bought ₹${e.buy.toFixed(2)}, ${sign}${pct.toFixed(1)}%). Exit now.`];
}
