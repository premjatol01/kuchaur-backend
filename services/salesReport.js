const { dayKey, hour } = require('../utils/istTime');
const { round2 } = require('./offerEngine');

/**
 * Money that really came in or went back, one row per payment or refund. Only paid bills count, on
 * the Indian day they were paid. A refund counts on the day it was given.
 */
function moneyMoves(sessions) {
  return sessions.filter((s) => s.paymentStatus === 'successful').flatMap((s) => {
    const paidAt = s.paidAt || s.closedAt || s.updatedAt;
    const total = Number(s.total) || 0;
    const rows = (s.payments || []).filter((p) => p.kind === 'payment');
    // Bills from before split payments have one method on the session itself.
    const payments = rows.length ? rows : [{ method: s.paymentMethod || 'cash', amount: total }];
    const first = { bill: 1, gst: Number(s.gst) || 0, discount: Number(s.discount) || 0 };
    return [
      ...payments.map((p, i) => ({ at: paidAt, method: p.method || 'other', amount: Number(p.amount) || 0, ...(i === 0 ? first : { bill: 0, gst: 0, discount: 0 }) })),
      ...(s.payments || []).filter((p) => p.kind === 'refund').map((p) => ({ at: p.at, method: p.method || 'other', amount: -p.amount, refund: p.amount, bill: 0, gst: -(p.gst || 0), discount: 0 })),
    ];
  });
}

const totals = (moves) => ({
  revenue: round2(moves.reduce((t, m) => t + m.amount, 0)),
  gst: round2(moves.reduce((t, m) => t + m.gst, 0)),
  discount: round2(moves.reduce((t, m) => t + m.discount, 0)),
  refunds: round2(moves.reduce((t, m) => t + (m.refund || 0), 0)),
  bills: moves.reduce((t, m) => t + m.bill, 0),
});

const groupBy = (rows, key) => rows.reduce((map, row) => map.set(key(row), [...(map.get(key(row)) || []), row]), new Map());
const byDay = (moves) => groupBy(moves, (m) => dayKey(m.at));
const byHour = (moves) => groupBy(moves, (m) => hour(m.at));
const byMethod = (moves) => groupBy(moves, (m) => m.method);

module.exports = { moneyMoves, totals, byDay, byHour, byMethod };
