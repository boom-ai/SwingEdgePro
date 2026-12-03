// Broker connection sheet: paste API key + today's access token. Stored on this device only.
import { loginWithTotp, loginWithOtp, startLogin } from '../engine/auth.js';
const KEY = 'sep.creds';
export const getCreds = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const clean = (s) => String(s || '').trim().replace(/^["']|["']$/g, '').replace(/^(bearer|token)\s+/i, '').replace(/\s+/g, '');
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export function openSettings() {
  if (document.querySelector('.sheet-wrap')) return;
  const saved = getCreds(), wrap = el('div', 'sheet-wrap'), sheet = el('div', 'sheet');
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  sheet.append(el('h3', null, 'Connect mStock'));
  const info = el('p', 'hint', saved ? `Connected${saved.savedAt ? ' · token saved ' + new Date(saved.savedAt).toLocaleString('en-IN', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : ''}. The access token expires daily; paste a new one each morning.`
    : 'Paste your API key and today\'s access token. They are stored only on this phone.');
  const field = (label, ph, val, area) => { const w = el('label', 'fld'); w.append(el('span', null, label)); const i = el(area ? 'textarea' : 'input'); if (!area) i.type = 'text'; else i.rows = 3; i.placeholder = ph; i.value = val || ''; i.autocomplete = 'off'; i.autocapitalize = 'none'; i.spellcheck = false; w.append(i); sheet.append(w); return i; };
  sheet.append(info);
  const key = field('API key', 'Paste API key', saved?.apiKey);
  const status = el('p', 'err');
  const store = (apiKey, accessToken) => { try { localStorage.setItem(KEY, JSON.stringify({ apiKey, accessToken, savedAt: Date.now() })); } catch { status.textContent = 'Could not save on this device.'; return false; } return true; };
  // Option 1: sign in. TOTP accounts: client ID + password + TOTP. SMS-OTP accounts: "Send OTP", then enter the SMS code. Password is used once, never stored.
  sheet.append(el('h4', null, 'Sign in to get today\'s token'));
  const cid = field('Client ID', 'mStock login ID', ''), pw = field('Password', 'mStock password', ''), tp = field('Code', 'TOTP from authenticator, or SMS OTP', '');
  pw.type = 'password'; pw.autocomplete = 'off'; tp.inputMode = 'numeric';
  let otpSent = false;
  const busy = (b, on, label) => { b.disabled = on; b.textContent = on ? 'Please wait…' : label; };
  const done = (apiKey, token) => { if (store(apiKey, token)) location.reload(); };
  const go = el('button', 'btn primary', 'Sign in with TOTP'), sms = el('button', 'btn', 'Send SMS OTP instead');
  const wide = (b) => { b.style.width = '100%'; b.style.flex = 'none'; b.style.marginBottom = '8px'; };
  wide(go); wide(sms);
  go.onclick = async () => {
    status.textContent = ''; status.className = 'err'; const label = go.textContent; busy(go, true, label);
    try {
      const apiKey = clean(key.value);
      done(apiKey, otpSent ? await loginWithOtp({ apiKey, otp: tp.value }) : await loginWithTotp({ clientId: cid.value, password: pw.value, apiKey, totp: tp.value }));
    } catch (e) { status.textContent = e.message + (otpSent ? '' : /TOTP/i.test(e.message) ? ' If TOTP is not enabled on your mStock account, tap "Send SMS OTP instead".' : ''); }
    finally { busy(go, false, label); }
  };
  sms.onclick = async () => {
    status.textContent = ''; status.className = 'err'; busy(sms, true, 'Send SMS OTP instead');
    try { await startLogin({ clientId: cid.value, password: pw.value }); otpSent = true; tp.value = ''; tp.placeholder = 'OTP from SMS'; go.textContent = 'Verify OTP & connect'; status.className = 'ok'; status.textContent = 'Password accepted. Enter the OTP sent to your registered mobile, then tap Verify.'; }
    catch (e) { status.textContent = e.message; } finally { busy(sms, false, 'Send SMS OTP again'); }
  };
  sheet.append(status, go, sms);
  // Option 2: paste a token obtained elsewhere.
  sheet.append(el('h4', null, 'Or paste a token you already have'));
  const tok = field('Access token', 'Paste access token', saved?.accessToken, true);
  const err = status;
  const row = el('div', 'btns'), save = el('button', 'btn', 'Save pasted token'), cancel = el('button', 'btn', 'Cancel');
  save.onclick = () => {
    const apiKey = clean(key.value), accessToken = clean(tok.value);
    if (apiKey.length < 6 || accessToken.length < 10) { err.textContent = 'Enter both the API key and the access token.'; return; }
    if (store(apiKey, accessToken)) location.reload();
  };
  cancel.onclick = close; row.append(save, cancel);
  if (saved) { const del = el('button', 'btn danger', 'Disconnect'); del.onclick = () => { try { localStorage.removeItem(KEY); } catch {} location.reload(); }; row.append(del); }
  sheet.append(row); wrap.append(sheet); document.body.append(wrap);
}
