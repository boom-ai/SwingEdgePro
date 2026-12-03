// RFC 6238 TOTP (HMAC-SHA1, 30 s, 6 digits): the same codes Google Authenticator shows for an mStock TOTP secret.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
// Accepts the bare setup key ("JBSW Y3DP ...") or a full otpauth:// URI from the QR code.
export function parseSecret(s) {
  s = String(s || '').trim(); const m = s.match(/[?&]secret=([^&]+)/i); if (m) s = decodeURIComponent(m[1]);
  return s.toUpperCase().replace(/[\s=-]/g, '');
}
export function base32Decode(s) {
  s = parseSecret(s); let bits = 0, val = 0; const out = [];
  for (const ch of s) { const i = B32.indexOf(ch); if (i < 0) throw new Error('TOTP secret has an invalid character: ' + ch); val = ((val << 5) | i) & 0xffff; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
export async function totp(secret, t = Date.now(), { step = 30, digits = 6 } = {}) {
  const key = base32Decode(secret); if (key.length < 10) throw new Error('TOTP secret is too short. Copy the full setup key.');
  let c = Math.floor(t / 1000 / step); const msg = new Uint8Array(8); for (let i = 7; i >= 0; i--) { msg[i] = c & 255; c = Math.floor(c / 256); }
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', k, msg)), o = h[h.length - 1] & 15;
  const bin = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}
// Seconds left in the current code's window; avoid sending a code that expires in transit.
export const secondsLeft = (t = Date.now(), step = 30) => step - Math.floor(t / 1000) % step;
