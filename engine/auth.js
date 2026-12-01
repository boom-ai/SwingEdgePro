// mStock Type A login via TOTP (documented flow): POST connect/login (username, password) -> POST session/verifytotp (api_key, totp) -> data.access_token.
// The password is used for this one call and never stored. NOT yet run against a live account; errors from the server are surfaced as-is.
const BASE = 'https://api.mstock.trade/openapi/typea';
const H = { 'X-Mirae-Version': '1', 'Content-Type': 'application/x-www-form-urlencoded' };
async function post(fetchImpl, path, params) {
  let res; try { res = await fetchImpl(BASE + path, { method: 'POST', headers: H, body: new URLSearchParams(params).toString() }); } catch { throw new Error('Network error. Check your internet connection.'); }
  let j = null; try { j = await res.json(); } catch { /* non-JSON body */ }
  const msg = j?.message || j?.error_type || null;
  if (!res.ok) throw new Error(res.status === 403 ? 'API key invalid or expired.' : res.status === 400 ? (msg || 'Incorrect TOTP code.') : (msg || 'Request failed (' + res.status + ').'));
  return j;
}
export async function loginWithTotp({ clientId, password, apiKey, totp, fetchImpl = globalThis.fetch }) {
  if (!clientId || !password || !apiKey || !/^\d{6}$/.test(String(totp).trim())) throw new Error('Enter client ID, password and the 6-digit TOTP code.');
  const a = await post(fetchImpl, '/connect/login', { username: clientId.trim(), password });
  if (a?.status && /error|fail/i.test(String(a.status))) throw new Error(a.message || 'Login failed. Check client ID and password.');
  const b = await post(fetchImpl, '/session/verifytotp', { api_key: apiKey.trim(), totp: String(totp).trim() });
  const token = b?.data?.access_token; if (!token) throw new Error(b?.message || 'Login did not return a token. Is TOTP enabled on your mStock API account?');
  return token;
}
