// The buyer's side of a prepaid order: see the payment, and (sandbox only) complete it on the test page.
import { Router } from 'express';
import { requireRole } from '../auth.js';
import { audit, tx } from '../db.js';
import { provider, paymentMode } from '../payments.js';
import { toTaka } from '../pricing.js';

export default function paymentRoutes(db) {
  const r = Router();
  r.use(requireRole('buyer'));

  const own = (req) => db.prepare(`
    SELECT p.* FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.id = ? AND o.buyer_id = ?`)
    .get(Number(req.params.id), req.user.id);

  r.get('/:id', (req, res) => {
    const p = own(req);
    if (!p) return res.status(404).json({ error: 'not_found' });
    res.json({
      payment: {
        id: p.id, orderId: p.order_id, provider: p.provider, amount: toTaka(p.amount), status: p.status,
        trxId: p.trx_id, mode: paymentMode(),
      },
    });
  });

  r.post('/:id/sandbox', (req, res) => {
    if (paymentMode() !== 'sandbox') return res.status(404).json({ error: 'not_found' });
    const p = own(req);
    if (!p) return res.status(404).json({ error: 'not_found' });
    if (p.status !== 'initiated') return res.status(400).json({ error: 'payment_done' });
    if (req.body.outcome === 'success') {
      const { trxId } = provider(p.provider).complete(p);
      tx(db, () => {
        db.prepare(`UPDATE payments SET status = 'held', trx_id = ?, updated_at = datetime('now') WHERE id = ?`).run(trxId, p.id);
        db.prepare("UPDATE orders SET payment_status = 'held', updated_at = datetime('now') WHERE id = ?").run(p.order_id);
        audit(db, req.user.id, 'payment_held', { orderId: p.order_id, amount: toTaka(p.amount), provider: p.provider, trxId });
      });
      return res.json({ ok: true, status: 'held', trxId, orderId: p.order_id });
    }
    db.prepare(`UPDATE payments SET status = 'failed', updated_at = datetime('now') WHERE id = ?`).run(p.id);
    res.json({ ok: true, status: 'failed', orderId: p.order_id });
  });

  return r;
}
