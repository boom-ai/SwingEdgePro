import test from 'node:test'; import assert from 'node:assert/strict';
import { totp, parseSecret, base32Decode } from '../totp.js';
// RFC 6238 Appendix B (SHA1 secret "12345678901234567890"); the 6-digit code is the last 6 of the 8-digit vector.
const S = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
test('TOTP matches RFC 6238 vectors', async () => {
  for (const [sec, code8] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']])
    assert.equal(await totp(S, sec * 1000), code8.slice(-6), 't=' + sec);
  assert.equal(await totp(S, 59000, { digits: 8 }), '94287082');
});
test('secret parsing: spaces, lowercase, otpauth URI, bad input', async () => {
  assert.equal(parseSecret('gezd gnbv gy3t qojq'), 'GEZDGNBVGY3TQOJQ');
  assert.equal(parseSecret('otpauth://totp/mStock:AB12?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=mStock'), S);
  assert.equal(await totp('otpauth://totp/x?secret=' + S.toLowerCase(), 59000), '287082');
  assert.throws(() => base32Decode('ABC!'), /invalid character/); await assert.rejects(totp('GEZD', 0), /too short/);
});
