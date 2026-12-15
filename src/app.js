// Builds the Express app. Kept separate from server.js so tests can start it on an in-memory database.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadUser } from './auth.js';
import authRoutes from './routes/auth.js';
import marketRoutes from './routes/market.js';
import farmerRoutes from './routes/farmer.js';
import orderRoutes from './routes/orders.js';
import adminRoutes from './routes/admin.js';
import hubRoutes from './routes/hub.js';
import paymentRoutes from './routes/payments.js';
import smsRoutes from './routes/sms.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createApp(db) {
  const app = express();
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
    });
    next();
  });

  app.use(express.json({ limit: '50kb' }));

  // Writes must be JSON: a plain HTML form on another site cannot send that, which blocks CSRF.
  app.use('/api', (req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.is('application/json')) {
      return res.status(415).json({ error: 'json_required' });
    }
    next();
  });

  app.use(loadUser(db));
  app.use('/api/auth', authRoutes(db));
  app.use('/api', marketRoutes(db));
  app.use('/api/farmer', farmerRoutes(db));
  app.use('/api/orders', orderRoutes(db));
  app.use('/api/admin', adminRoutes(db));
  app.use('/api/hub', hubRoutes(db));
  app.use('/api/payments', paymentRoutes(db));
  app.use('/api/sms', smsRoutes(db));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));

  app.use(express.static(path.join(here, '..', 'public'), { extensions: ['html'] }));

  // Last stop for errors: known ones carry a status, anything else is a 500 without internals.
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json' });
    if (err.status && err.code) return res.status(err.status).json({ error: err.code, ...err.extra });
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  });

  return app;
}
