// Escrow payments. The buyer's advance is HELD until the hub confirms delivery, then RELEASED to
// farmers' payouts; a cancelled order is REFUNDED. Providers sit behind one interface.
//
// PAYMENT_MODE=sandbox (default): bKash and Nagad are simulated by the built-in test page (/pay).
// For the pilot, a live provider implements the same create/refund calls against the bKash
// tokenized checkout or Nagad API with merchant credentials, and payments must run through a
// Bangladesh Bank approved escrow / payment service.
import crypto from 'node:crypto';
import { HttpError } from './errors.js';

export const METHODS = ['cod', 'bkash', 'nagad'];

const sandbox = {
  // Returns where to send the buyer to pay.
  create(payment) {
    return { providerId: `SBX-${payment.id}-${crypto.randomBytes(4).toString('hex')}`, redirect: `/pay?payment=${payment.id}` };
  },
  complete() {
    return { trxId: `TRX${crypto.randomBytes(5).toString('hex').toUpperCase()}` };
  },
  refund() {
    return { ok: true };
  },
};

export function provider(name) {
  const mode = process.env.PAYMENT_MODE || 'sandbox';
  if (mode !== 'sandbox') throw new HttpError(503, 'payment_provider_not_configured', { provider: name });
  return sandbox;
}

export const paymentMode = () => process.env.PAYMENT_MODE || 'sandbox';

export function startPayment(db, orderId, method, amount) {
  const { lastInsertRowid } = db.prepare(
    "INSERT INTO payments (order_id, provider, amount, status) VALUES (?, ?, ?, 'initiated')").run(orderId, method, amount);
  const p = { id: Number(lastInsertRowid), orderId, amount };
  const { providerId, redirect } = provider(method).create(p);
  db.prepare('UPDATE payments SET provider_id = ? WHERE id = ?').run(providerId, p.id);
  db.prepare("UPDATE orders SET payment_status = 'unpaid' WHERE id = ?").run(orderId);
  return { paymentId: p.id, redirect };
}

// Money back to the buyer for the part of a held payment that is not owed.
export function refundPayment(db, orderId, amount) {
  const pay = db.prepare("SELECT * FROM payments WHERE order_id = ? AND status = 'held'").get(orderId);
  if (!pay || amount <= 0) return 0;
  const give = Math.min(amount, pay.amount - pay.refunded);
  provider(pay.provider).refund(pay, give);
  const full = pay.refunded + give >= pay.amount;
  db.prepare(`UPDATE payments SET refunded = refunded + ?, status = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(give, full ? 'refunded' : 'held', pay.id);
  return give;
}

export function releasePayment(db, orderId) {
  db.prepare(`UPDATE payments SET status = 'released', updated_at = datetime('now') WHERE order_id = ? AND status = 'held'`)
    .run(orderId);
}
