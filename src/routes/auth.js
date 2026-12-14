import { Router } from 'express';
import {
  hashPassword, verifyPassword, createSession, destroySession, setSessionCookie,
  readCookie, makeLimiter, PHONE_RE, COOKIE,
} from '../auth.js';
import { audit } from '../db.js';
import { sendOtp, checkOtp } from '../otp.js';
import { DISTRICTS, DISTRICT_NAMES } from '../districts.js';

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export default function authRoutes(db) {
  const r = Router();
  const loginLimiter = makeLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });

  r.post('/register', (req, res) => {
    const role = str(req.body.role);
    const name = str(req.body.name, 80);
    const phone = str(req.body.phone, 20);
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const district = str(req.body.district, 40);
    const address = str(req.body.address, 300);
    const nidLast4 = str(req.body.nid_last4, 4);

    if (!['farmer', 'buyer'].includes(role)) return res.status(400).json({ error: 'invalid_role' });
    if (name.length < 2) return res.status(400).json({ error: 'invalid_name' });
    if (!PHONE_RE.test(phone)) return res.status(400).json({ error: 'invalid_phone' });
    if (password.length < 6 || password.length > 128) return res.status(400).json({ error: 'weak_password' });
    if (!DISTRICTS.includes(district)) return res.status(400).json({ error: 'invalid_district' });
    if (role === 'farmer' && !/^\d{4}$/.test(nidLast4)) return res.status(400).json({ error: 'invalid_nid' });
    if (db.prepare('SELECT 1 FROM users WHERE phone = ?').get(phone)) {
      return res.status(409).json({ error: 'phone_taken' });
    }

    const { lastInsertRowid } = db.prepare(`
      INSERT INTO users (role, name, phone, password_hash, district, address, nid_last4, verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(role, name, phone, hashPassword(password), district, address || null,
        role === 'farmer' ? nidLast4 : null, role === 'buyer' ? 1 : 0);
    const id = Number(lastInsertRowid);
    audit(db, id, 'register', { role });

    const { token, maxAge } = createSession(db, id);
    setSessionCookie(res, token, maxAge);
    res.status(201).json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)) });
  });

  r.post('/login', (req, res) => {
    const phone = str(req.body.phone, 20);
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!loginLimiter(`${phone}|${req.ip}`)) return res.status(429).json({ error: 'too_many_attempts' });

    const user = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'wrong_credentials' });
    }
    const { token, maxAge } = createSession(db, user.id);
    setSessionCookie(res, token, maxAge);
    res.json({ user: publicUser(user) });
  });

  r.post('/logout', (req, res) => {
    destroySession(db, readCookie(req, COOKIE));
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  r.get('/me', (req, res) => res.json({ user: req.user ? publicUser(req.user) : null }));

  // Phone check: a code by SMS. Buyers must pass it before ordering; farmers before verification.
  r.post('/otp/send', async (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'login_required' });
    if (req.user.phone_verified) return res.json({ ok: true, alreadyVerified: true });
    const out = await sendOtp(db, req.user.phone, 'phone');
    res.json({ ok: true, ...out });
  });

  r.post('/otp/verify', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'login_required' });
    checkOtp(db, req.user.phone, 'phone', req.body.code);
    db.prepare('UPDATE users SET phone_verified = 1 WHERE id = ?').run(req.user.id);
    audit(db, req.user.id, 'phone_verified', null);
    res.json({ ok: true });
  });

  r.get('/districts', (_req, res) => res.json({ districts: DISTRICT_NAMES }));

  return r;
}

function publicUser(u) {
  return {
    id: u.id, role: u.role, name: u.name, phone: u.phone,
    district: u.district, address: u.address, verified: Boolean(u.verified),
    phoneVerified: Boolean(u.phone_verified), hubDistrict: u.hub_district || null,
  };
}
