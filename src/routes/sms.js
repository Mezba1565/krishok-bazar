// Incoming SMS from the SMS gateway (webhook). The gateway must send the shared secret in the
// X-SMS-Secret header, set by SMS_INBOUND_SECRET. Without that setting the webhook is off.
import { Router } from 'express';
import crypto from 'node:crypto';
import { makeLimiter, PHONE_RE } from '../auth.js';
import { handleSms } from '../smsCommands.js';

const same = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

// Gateways send numbers as 8801XXXXXXXXX, +8801..., or 01...: keep the local 11 digits.
export const localPhone = v => String(v || '').replace(/[^\d]/g, '').replace(/^880/, '0');

export default function smsRoutes(db) {
  const r = Router();
  const perPhone = makeLimiter({ limit: 20, windowMs: 60 * 60 * 1000 });

  r.post('/inbound', async (req, res) => {
    const secret = process.env.SMS_INBOUND_SECRET;
    if (!secret) return res.status(503).json({ error: 'sms_inbound_not_configured' });
    if (!same(req.get('x-sms-secret') || '', secret)) return res.status(401).json({ error: 'bad_secret' });
    const phone = localPhone(req.body.from);
    if (!PHONE_RE.test(phone)) return res.status(400).json({ error: 'invalid_phone' });
    if (!perPhone(phone)) return res.status(429).json({ error: 'too_many_attempts' });
    const out = await handleSms(db, phone, req.body.text);
    res.json(out);
  });

  return r;
}
