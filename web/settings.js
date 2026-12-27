// Broker connection sheet: paste API key + today's access token. Stored on this device only.
import { loginWithTotp, loginWithOtp, startLogin } from '../engine/auth.js';
import { getToken, setToken, clearToken, upload } from './cloud.js';
import { runIntradayLab } from './lab.js';
import { totp, secondsLeft } from '../engine/totp.js';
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
  const hd = el('div', 'lh'), x = el('button', 'conn', 'Close'); x.type = 'button'; x.onclick = close; hd.append(el('h3', null, 'Connect and settings'), x); sheet.append(hd);
  const info = el('p', 'hint', saved ? `Connected${saved.savedAt ? ' · token saved ' + new Date(saved.savedAt).toLocaleString('en-IN', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : ''}. mStock sign-ins last one day; auto-login renews them for you.`
    : 'Sign in to mStock for live prices. Everything you enter stays on this phone.');
  let into = sheet; const fold = (title, open) => { const d = el('details', 'fold'), i = el('div', 'in'); d.open = !!open; d.append(el('summary', null, title), i); return [d, i]; };
  const field = (label, ph, val, area) => { const w = el('label', 'fld'); w.append(el('span', null, label)); const i = el(area ? 'textarea' : 'input'); if (!area) i.type = 'text'; else i.rows = 3; i.placeholder = ph; i.value = val || ''; i.autocomplete = 'off'; i.autocapitalize = 'none'; i.spellcheck = false; w.append(i); into.append(w); return i; };
  sheet.append(info);
  // Last price-fetch failure, word for word from mStock, so problems can be diagnosed.
  try { const fe = JSON.parse(localStorage.getItem('sep.feedError')); if (fe?.msg && Date.now() - fe.t < 6 * 3600e3) into.append(el('p', 'err', `Last price fetch failed at ${new Date(fe.t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}: ${/failed to fetch|network/i.test(fe.msg) ? 'could not reach mStock (internet dropped or slow). It retries automatically.' : fe.msg}`)); } catch {}
  const autoBox = el('div', 'auto'); sheet.append(autoBox);
  const [manual, manIn] = fold('API key and manual sign-in', !saved); sheet.append(manual); into = manIn;
  const key = field('API key', 'Paste API key', saved?.apiKey); key.type = 'password';
  const status = el('p', 'err');
  const store = (apiKey, accessToken) => { try { localStorage.setItem(KEY, JSON.stringify({ apiKey, accessToken, savedAt: Date.now() })); } catch { status.textContent = 'Could not save on this device.'; return false; } return true; };
  // Auto-login (recommended): stored encrypted, fetches a fresh token every morning without any input.
  if (autoSupported()) getAuto().then((a) => {
    autoBox.append(el('h4', null, 'Auto-login (no daily sign-in)'));
    if (a) {
      autoBox.append(el('p', 'hint ok', `On for ${a.clientId}. A fresh token is fetched automatically every morning.`));
      // Your own TOTP, read from this phone's encrypted storage: the live 6-digit code (to sign in to mStock elsewhere) and, on request, the setup key.
      const code = el('p', 'hint'), copy = el('button', 'btn', 'Copy code'); let cur = '';
      const tick = async () => { if (!code.isConnected) return clearInterval(iv); cur = await totp(a.secret); code.textContent = `TOTP code: ${cur.slice(0, 3)} ${cur.slice(3)} · ${secondsLeft()}s left`; };
      const iv = setInterval(tick, 1000); tick();
      copy.onclick = () => navigator.clipboard?.writeText(cur).then(() => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy code'; }, 1500); });
      const keyLine = el('p', 'hint'), reveal = el('button', 'btn', 'Show TOTP setup key');
      reveal.onclick = () => { if (keyLine.textContent) { keyLine.textContent = ''; reveal.textContent = 'Show TOTP setup key'; return; }
        if (!confirm('Show your TOTP setup key? Anyone who sees it can generate your mStock codes. Do not screenshot or share it.')) return;
        keyLine.textContent = 'Setup key: ' + a.secret.replace(/(.{4})/g, '$1 ').trim(); reveal.textContent = 'Hide setup key'; };
      const copyKey = el('button', 'btn', 'Copy setup key'); copyKey.onclick = () => navigator.clipboard?.writeText(a.secret).then(() => { copyKey.textContent = 'Copied'; setTimeout(() => { copyKey.textContent = 'Copy setup key'; }, 1500); });
      const row = el('div', 'row'); row.append(copy, reveal, copyKey); const [codeF, codeIn] = fold('TOTP code and auto-login'); codeIn.append(code, row, keyLine); autoBox.append(codeF);
      const off = el('button', 'btn danger', 'Turn off auto-login'); off.style.width = '100%'; off.style.flex = 'none';
      off.onclick = async () => { await clearAuto(); location.reload(); }; codeIn.append(off); return;
    }
    autoBox.append(el('p', 'hint', 'Needs TOTP enabled on mStock. Also needs your API key, entered under "API key and manual sign-in" below. Enter the TOTP setup key (the text under the QR code, or the otpauth:// link). Saved encrypted on this phone only.'));
    const ac = field('Client ID', 'mStock login ID', ''), ap = field('Password', 'mStock password', ''), as = field('TOTP setup key', 'Text under the QR code', '');
    ap.type = as.type = 'password'; autoBox.append(ac.parentElement, ap.parentElement, as.parentElement);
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
  into.append(el('h4', null, autoSupported() ? 'Or sign in just for today' : 'Sign in to get today\'s token'));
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
  into.append(status, go, sms);
  // Option 2: paste a token obtained elsewhere.
  into.append(el('h4', null, 'Or paste a token you already have'));
  const tok = field('Access token', saved?.accessToken ? 'One is saved. Paste to replace it' : 'Paste access token', ''); tok.type = 'password';
  const err = status;
  const row = el('div', 'btns'), save = el('button', 'btn', 'Save pasted token');
  save.onclick = () => {
    const apiKey = clean(key.value), accessToken = clean(tok.value);
    if (apiKey.length < 6 || accessToken.length < 10) { err.textContent = 'Enter both the API key and the access token.'; return; }
    if (store(apiKey, accessToken)) location.reload();
  };
  row.append(save);
  if (saved) { const del = el('button', 'btn danger', 'Disconnect'); del.onclick = () => { try { localStorage.removeItem(KEY); } catch {} location.reload(); }; row.append(del); }
  into.append(row); into = sheet;
  // Strategy lab: test the intraday strategy on ~1 year of real 15-minute history, using the saved mStock login.
  const [labF, labIn] = fold('Intraday lab (stopped)'), [cloudF, cloudIn] = fold('Cloud backup');
  labIn.append(el('p', 'hint', 'Replays the intraday picks on a year of real 15-minute prices for 100 liquid stocks. The first run downloads data for 20 to 30 minutes with the app open; it resumes if interrupted.'));
  const labOut = el('div'), labMsg = el('p', 'hint'), labBtn = el('button', 'btn', localStorage.getItem('sep.labResult') ? 'Run again (about 1 minute)' : 'Run the test'); labBtn.style.width = '100%'; labBtn.style.flex = 'none';
  const showLab = (r) => { labOut.textContent = ''; if (!r) return;
    const d = (t) => new Date(t + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    labOut.append(el('p', r.recommended ? 'err ok' : 'err', r.recommended ? `${r.recommended.rule}, ${r.recommended.levelsName}: passed. The app now uses it, on paper first.` : 'Nothing passed. Every setting lost money after costs, or was too close to luck, so intraday and options stay paused.'));
    const t = el('table', 'lab'), h = el('tr'); for (const c of ['Setting', 'Won', 'Avg R']) h.append(el('th', null, c)); t.append(h);
    for (const [k, v] of Object.entries(r.results).sort((a, b) => b[1].meanR - a[1].meanR)) { const [rule, lv] = k.split(' | '), tr = el('tr'), n = el('td', null, rule === 'random' ? 'Random stocks' : rule === 'app picks' ? 'App picks' : 'Opening range'); n.append(el('small', null, `${lv ?? ''} · ${v.trades} trades`)); tr.append(n, el('td', null, Math.round(v.win * 100) + '%'), el('td', v.meanR >= 0 ? 'g' : 'r', (v.meanR >= 0 ? '+' : '−') + Math.abs(v.meanR).toFixed(3))); t.append(tr); }
    labOut.append(t, el('p', 'hint', `${r.days} trading days, ${d(r.from)} to ${d(r.to)}. Avg R is the average result per trade as a share of the amount risked, after costs.`)); };
  try { showLab(JSON.parse(localStorage.getItem('sep.labResult'))); } catch {}
  labBtn.onclick = async () => { labBtn.disabled = true; labMsg.textContent = 'Starting…';
    try { const r = await runIntradayLab({ creds: getCreds(), onProgress: (m) => { labMsg.textContent = m; } }); labMsg.textContent = 'Done.'; showLab(r); }
    catch (e) { labMsg.textContent = 'Stopped: ' + (e?.message || e) + ' (tap again to resume)'; } finally { labBtn.disabled = false; } };
  const unp = el('label', 'chk'), cb = el('input'); cb.type = 'checkbox'; try { cb.checked = JSON.parse(localStorage.getItem('sep.showUnproven')) === true; } catch {}
  cb.onchange = () => { try { localStorage.setItem('sep.showUnproven', JSON.stringify(cb.checked)); const L = JSON.parse(localStorage.getItem('sep.locks') || '{}'); delete L.INTRADAY; delete L.FNO; localStorage.setItem('sep.locks', JSON.stringify(L)); } catch {} location.reload(); }; // applies at once
  unp.append(cb, el('span', null, 'Show the unproven intraday and option picks anyway. They lost money in the test, so follow them on paper only.'));
  labIn.append(labBtn, labMsg, labOut, unp);
  // Cloud sync: learning + history are kept in the GitHub repo and restored automatically on any new install.
  const cbox = el('div'); cloudIn.append(cbox); sheet.append(cloudF, labF);
  const fmt = (t) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  getToken().then((tok) => {
    const last = +localStorage.getItem('sep.lastSync') || 0, err = localStorage.getItem('sep.lastSyncErr');
    if (tok) {
      cbox.append(el('p', 'hint ok', `On. Learning, history and P/L are saved to GitHub automatically${last ? ' · last sync ' + fmt(last) : ''}. A new install restores them on first launch.`));
      if (err) cbox.append(el('p', 'err', 'Last sync failed: ' + err));
      const r = el('div', 'btns'), now = el('button', 'btn', 'Sync now'), off = el('button', 'btn danger', 'Turn off'), m = el('p', 'err');
      now.onclick = async () => { m.className = 'err'; m.textContent = 'Syncing…'; try { await upload({ force: true }); m.className = 'err ok'; m.textContent = 'Synced.'; } catch (e) { m.textContent = e.message; } };
      off.onclick = async () => { await clearToken(); location.reload(); };
      r.append(now, off); cbox.append(r, m); return;
    }
    cbox.append(el('p', 'hint', 'Paste a GitHub fine-grained token (repository: SwingEdgePro only, permission: Contents read & write). Stored encrypted on this phone. New installs restore without it; it is only needed to save.'));
    const tf = field('GitHub token', 'github_pat_…', ''); tf.type = 'password'; cbox.append(tf.parentElement);
    const m = el('p', 'err'), on = el('button', 'btn primary', 'Turn on cloud sync'); on.style.width = '100%'; on.style.flex = 'none';
    on.onclick = async () => { m.className = 'err'; m.textContent = ''; const t = tf.value.trim(); if (t.length < 20) { m.textContent = 'Paste the full token.'; return; }
      on.disabled = true; on.textContent = 'Checking with GitHub…';
      try { await upload({ force: true, token: t }); await setToken(t); location.reload(); } catch (e) { m.textContent = e.message; } finally { on.disabled = false; on.textContent = 'Turn on cloud sync'; } };
    cbox.append(m, on);
  });
  document.documentElement.style.overflow = 'hidden'; new MutationObserver((_, o) => { if (!wrap.isConnected) { document.documentElement.style.overflow = ''; o.disconnect(); } }).observe(document.body, { childList: true });
  wrap.append(sheet); document.body.append(wrap);
}
