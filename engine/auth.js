// mStock Type A login (tradingapi.mstock.com/docs/v1/typeA/User):
//   connect/login (username, password)  -> triggers an SMS OTP unless TOTP is enabled
//   session/verifytotp (api_key, totp)  -> data.access_token        [TOTP accounts]
//   session/token (api_key, request_token=OTP, checksum) -> data.access_token   [SMS OTP accounts]
// mStock reports some failures with HTTP 200 + error_type, so every response body is checked. The password is never stored.
const BASE = 'https://api.mstock.trade/openapi/typea';
const H = { 'X-Mirae-Version': '1', 'Content-Type': 'application/x-www-form-urlencoded' };
async function post(fetchImpl, path, params) {
  let res; try { res = await fetchImpl(BASE + path, { method: 'POST', headers: H, body: new URLSearchParams(params).toString() }); }
  catch { throw new Error('Could not reach mStock. Check your internet connection.'); }
  let j = null; try { j = await res.json(); } catch { /* non-JSON body */ }
  const msg = j?.message || j?.data?.message || null;
  if (res.status === 403) throw new Error('mStock: API key suspended or expired. Regenerate it on trade.mstock.com → Trading APIs.' + (msg ? ` (${msg})` : ''));
  if (!res.ok) throw new Error(`mStock (${res.status}): ${msg || 'request failed'}`);
  if (j?.error_type || (j?.status && j.status !== 'success')) throw new Error('mStock: ' + (msg || j.error_type || 'request rejected'));
  return j;
}
const need = (v, what) => { if (!String(v ?? '').trim()) throw new Error('Enter your ' + what + '.'); return String(v).trim(); };
const tokenOf = (b) => { const t = b?.data?.access_token; if (!t) throw new Error('mStock did not return an access token.'); return t; };
// Step 1 (both flows). Returns true when mStock accepted the credentials (and, for non-TOTP accounts, sent an SMS OTP).
export async function startLogin({ clientId, password, fetchImpl = globalThis.fetch }) {
  await post(fetchImpl, '/connect/login', { username: need(clientId, 'client ID'), password: need(password, 'password') }); return true;
}
export async function loginWithTotp({ clientId, password, apiKey, totp, fetchImpl = globalThis.fetch }) {
  need(apiKey, 'API key'); if (!/^\d{6}$/.test(String(totp ?? '').trim())) throw new Error('Enter the 6-digit TOTP code from your authenticator app.');
  await startLogin({ clientId, password, fetchImpl });
  return tokenOf(await post(fetchImpl, '/session/verifytotp', { api_key: apiKey.trim(), totp: String(totp).trim() }));
}
// SMS OTP flow: call startLogin first (sends the OTP), then this. checksum: the docs give no formula, only the example value "L".
export async function loginWithOtp({ apiKey, otp, checksum = 'L', fetchImpl = globalThis.fetch }) {
  need(apiKey, 'API key'); const code = need(otp, 'OTP');
  return tokenOf(await post(fetchImpl, '/session/token', { api_key: apiKey.trim(), request_token: code, checksum }));
}
