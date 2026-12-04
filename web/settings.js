// Broker connection sheet: paste API key + today's access token. Stored on this device only.
import { loginWithTotp, loginWithOtp, startLogin } from '../engine/auth.js';
import { saveBackup, restoreBackup } from './backup.js';
import { autoSupported, getAuto, saveAuto, clearAuto, autoLogin } from './autologin.js';
const KEY = 'sep.creds';
export const saveCreds = (apiKey, accessToken) => localStorage.setItem(KEY, JSON.stringify({ apiKey, accessToken, savedAt: Date.now() }));
export const getCreds = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const clean = (s) => String(s || '').trim().replace(/^["']|["']$/g, '').replace(/^(bearer|token)\s+/i, '').replace(/\s+/g, '');
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export function openSettings() {
  if (document.querySelector('.sheet-wrap')) return;
  const saved = getCreds(), wrap = el('div', 'sheet-wrap'), sheet = el('div', 'sheet');
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  sheet.append(el('h3', null, 'Connect mStock'));
  const info = el('p', 'hint', saved ? `Connected${saved.savedAt ? ' · token saved ' + new Date(saved.savedAt).toLocaleString('en-IN', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : ''}. Tokens expire daily; with auto-login on, a new one is fetched automatically.`
    : 'Paste your API key and today\'s access token. They are stored only on this phone.');
  const field = (label, ph, val, area) => { const w = el('label', 'fld'); w.append(el('span', null, label)); const i = el(area ? 'textarea' : 'input'); if (!area) i.type = 'text'; else i.rows = 3; i.placeholder = ph; i.value = val || ''; i.autocomplete = 'off'; i.autocapitalize = 'none'; i.spellcheck = false; w.append(i); sheet.append(w); return i; };
  sheet.append(info);
  // Last price-fetch failure, word for word from mStock, so problems can be diagnosed.
  try { const fe = JSON.parse(localStorage.getItem('sep.feedError')); if (fe?.msg && Date.now() - fe.t < 6 * 3600e3) sheet.append(el('p', 'err', `Last price fetch failed at ${new Date(fe.t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}: ${fe.msg}`)); } catch {}
  const key = field('API key', 'Paste API key', saved?.apiKey);
  const status = el('p', 'err');
  const store = (apiKey, accessToken) => { try { localStorage.setItem(KEY, JSON.stringify({ apiKey, accessToken, savedAt: Date.now() })); } catch { status.textContent = 'Could not save on this device.'; return false; } return true; };
  // Auto-login (recommended): stored encrypted, fetches a fresh token every morning without any input.
  const autoBox = el('div', 'auto'); sheet.append(autoBox);
  if (autoSupported()) getAuto().then((a) => {
    autoBox.append(el('h4', null, 'Auto-login (no daily sign-in)'));
    if (a) {
      autoBox.append(el('p', 'hint ok', `On for ${a.clientId}. A fresh token is fetched automatically every morning.`));
      const off = el('button', 'btn danger', 'Turn off auto-login'); off.style.width = '100%'; off.style.flex = 'none';
      off.onclick = async () => { await clearAuto(); location.reload(); }; autoBox.append(off); return;
    }
    autoBox.append(el('p', 'hint', 'Needs TOTP enabled on mStock. Enter the TOTP setup key (the text under the QR code, or the otpauth:// link). Saved encrypted on this phone only.'));
    const ac = field('Client ID', 'mStock login ID', ''), ap = field('Password', 'mStock password', ''), as = field('TOTP setup key', 'e.g. JBSWY3DPEHPK3PXP', '');
    ap.type = 'password'; autoBox.append(ac.parentElement, ap.parentElement, as.parentElement);
    const msg = el('p', 'err'), on = el('button', 'btn primary', 'Turn on auto-login'); on.style.width = '100%'; on.style.flex = 'none';
    on.onclick = async () => {
      msg.className = 'err'; msg.textContent = ''; on.disabled = true; on.textContent = 'Checking with mStock…';
      try {
        const a2 = { clientId: ac.value, password: ap.value, apiKey: clean(key.value), secret: as.value };
        if (!a2.clientId.trim() || !a2.password || !a2.apiKey || !as.value.trim()) throw new Error('Fill in API key, client ID, password and TOTP setup key.');
        const token = await autoLogin(a2); await saveAuto(a2); if (store(a2.apiKey, token)) location.reload();
      } catch (e) { msg.textContent = e.message; } finally { on.disabled = false; on.textContent = 'Turn on auto-login'; }
    };
    autoBox.append(msg, on);
  });
  // Option 1: sign in. TOTP accounts: client ID + password + TOTP. SMS-OTP accounts: "Send OTP", then enter the SMS code. Password is used once, never stored.
  sheet.append(el('h4', null, autoSupported() ? 'Or sign in just for today' : 'Sign in to get today\'s token'));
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
  sheet.append(row);
  // Backup & restore: learning (intraday + swing), history and P/L survive a reinstall or a new phone.
  sheet.append(el('h4', null, 'Backup & restore'));
  sheet.append(el('p', 'hint', 'Saves what the app has learned (intraday and swing), your history and P/L, and settings to one file. Passwords and keys are not included.'));
  const bmsg = el('p', 'err'), brow = el('div', 'btns'), bsave = el('button', 'btn', 'Back up now'), bload = el('button', 'btn', 'Restore from file');
  const file = el('input'); file.type = 'file'; file.accept = 'application/json,.json'; file.hidden = true;
  bsave.onclick = async () => { bmsg.className = 'err'; bmsg.textContent = ''; try { const s2 = await saveBackup(); bmsg.className = 'err ok'; bmsg.textContent = 'Backed up: ' + s2 + '.'; try { localStorage.setItem('sep.lastBackup', String(Date.now())); } catch {} } catch (e) { if (!/cancel/i.test(e?.message || '')) bmsg.textContent = 'Backup failed: ' + (e?.message || e); } };
  bload.onclick = () => file.click();
  file.onchange = async () => { const f = file.files?.[0]; if (!f) return; bmsg.className = 'err'; try { const s2 = restoreBackup(await f.text()); bmsg.className = 'err ok'; bmsg.textContent = 'Restored: ' + s2 + '. Reloading…'; setTimeout(() => location.reload(), 1500); } catch (e) { bmsg.textContent = e.message; } };
  brow.append(bsave, bload); sheet.append(brow, file, bmsg);
  try { const lb = +localStorage.getItem('sep.lastBackup'); sheet.append(el('p', 'hint', lb ? 'Last backup: ' + new Date(lb).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'No backup yet.')); } catch {}
  wrap.append(sheet); document.body.append(wrap);
}
