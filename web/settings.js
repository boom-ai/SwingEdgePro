// Broker connection sheet: paste API key + today's access token. Stored on this device only.
import { loginWithTotp } from '../engine/auth.js';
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
  // Option 1: sign in (TOTP). Password is used once and not stored.
  sheet.append(el('h4', null, 'Sign in to get today\'s token'));
  const cid = field('Client ID', 'mStock login ID', ''), pw = field('Password', 'mStock password', ''), tp = field('TOTP code', '6-digit code from authenticator', '');
  pw.type = 'password'; pw.autocomplete = 'off'; tp.inputMode = 'numeric'; tp.maxLength = 6;
  const go = el('button', 'btn primary', 'Sign in & connect'); go.style.width = '100%'; go.style.flex = 'none';
  go.onclick = async () => {
    status.textContent = ''; go.disabled = true; go.textContent = 'Signing in…';
    try { const apiKey = clean(key.value), token = await loginWithTotp({ clientId: cid.value, password: pw.value, apiKey, totp: tp.value }); if (store(apiKey, token)) location.reload(); }
    catch (e) { status.textContent = e.message; } finally { go.disabled = false; go.textContent = 'Sign in & connect'; }
  };
  sheet.append(go);
  // Option 2: paste a token obtained elsewhere.
  sheet.append(el('h4', null, 'Or paste a token you already have'));
  const tok = field('Access token', 'Paste access token', saved?.accessToken, true);
  const err = status; sheet.append(err);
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
