// Auto-login: client ID, password and TOTP secret live in Android Keystore-encrypted storage (never localStorage, never sent anywhere but mStock).
// Each morning (or whenever mStock rejects the token) the app generates the TOTP code itself and fetches a fresh access token.
import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { loginWithTotp } from '../engine/auth.js';
import { totp, secondsLeft, parseSecret } from '../engine/totp.js';
const K = 'sep.auto';
export const autoSupported = () => !!globalThis.Capacitor?.isNativePlatform?.();
export async function getAuto() {
  if (!autoSupported()) return null;
  try { const v = await SecureStorage.get(K); const a = typeof v === 'string' ? JSON.parse(v) : v; return a?.clientId && a?.secret ? a : null; } catch { return null; }
}
export async function saveAuto(a) { await SecureStorage.set(K, JSON.stringify({ clientId: a.clientId.trim(), password: a.password, apiKey: a.apiKey.trim(), secret: parseSecret(a.secret) })); }
export async function clearAuto() { try { await SecureStorage.remove(K); } catch { /* nothing stored */ } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function autoLogin(a) {
  if (secondsLeft() < 5) await sleep(secondsLeft() * 1000 + 300); // don't send a code that is about to roll over
  try { return await loginWithTotp({ clientId: a.clientId, password: a.password, apiKey: a.apiKey, totp: await totp(a.secret) }); }
  catch (e) {
    if (!/TOTP/i.test(e.message)) throw e;
    await sleep(secondsLeft() * 1000 + 300); // one retry with the next code (covers small clock drift)
    return loginWithTotp({ clientId: a.clientId, password: a.password, apiKey: a.apiKey, totp: await totp(a.secret) });
  }
}
