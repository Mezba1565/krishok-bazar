// One-time codes for checking a phone number. Only a hash of the code is stored.
import crypto from 'node:crypto';
import { sendSms, smsIsSimulated } from './sms.js';
import { HttpError } from './errors.js';

const TTL_MIN = 10;
const MAX_ATTEMPTS = 5;
const RESEND_SECONDS = 60;

const hash = code => crypto.createHash('sha256').update(`kb-otp:${code}`).digest('hex');
export const randomCode = digits => String(crypto.randomInt(0, 10 ** digits)).padStart(digits, '0');

export async function sendOtp(db, phone, purpose) {
  const last = db.prepare(`
    SELECT created_at FROM otp_codes WHERE phone = ? AND purpose = ?
    AND created_at > datetime('now', ?) ORDER BY id DESC LIMIT 1`).get(phone, purpose, `-${RESEND_SECONDS} seconds`);
  if (last) throw new HttpError(429, 'otp_wait', { seconds: RESEND_SECONDS });

  const code = randomCode(6);
  db.prepare('DELETE FROM otp_codes WHERE phone = ? AND purpose = ?').run(phone, purpose);
  db.prepare(`INSERT INTO otp_codes (phone, purpose, code_hash, expires_at) VALUES (?, ?, ?, datetime('now', ?))`)
    .run(phone, purpose, hash(code), `+${TTL_MIN} minutes`);
  await sendSms(phone, `Krishok Bazar code: ${code}. ${TTL_MIN} minute er moddhe din. Kauke code bolben na.`);
  return smsIsSimulated() ? { devCode: code } : {};
}

// Codes typed on a Bangla keyboard come as ০-৯: read them as 0-9.
export const digits = v => String(v ?? '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));

export function checkOtp(db, phone, purpose, code) {
  const row = db.prepare(`
    SELECT * FROM otp_codes WHERE phone = ? AND purpose = ? AND expires_at > datetime('now')
    ORDER BY id DESC LIMIT 1`).get(phone, purpose);
  if (!row) throw new HttpError(400, 'otp_expired');
  if (row.attempts >= MAX_ATTEMPTS) throw new HttpError(429, 'otp_locked');
  if (hash(digits(code)) !== row.code_hash) {
    db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    throw new HttpError(400, 'otp_wrong', { left: MAX_ATTEMPTS - row.attempts - 1 });
  }
  db.prepare('DELETE FROM otp_codes WHERE id = ?').run(row.id);
}
