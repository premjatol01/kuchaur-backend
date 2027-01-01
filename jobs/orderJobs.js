const Session = require('../models/Session');
const { announceClosed } = require('../controllers/orders');

const EVERY = 5 * 60 * 1000;
const EMPTY_AFTER = 30 * 60 * 1000;
const ONE_OPEN = 'one_open_session_per_table';

/** Frees tables where a session was opened but nothing was ordered for 30 minutes. */
async function closeEmptySessions(now = new Date()) {
  const empty = await Session.find({ status: 'active', 'orderIds.0': { $exists: false }, startedAt: { $lt: new Date(now.getTime() - EMPTY_AFTER) } }).select('_id').limit(200).lean();
  for (const { _id } of empty) {
    // Checked again while closing, in case an order arrived.
    const closed = await Session.findOneAndUpdate(
      { _id, status: 'active', 'orderIds.0': { $exists: false } },
      { $set: { status: 'completed', paymentStatus: 'not_required', closedAt: now, closeReason: 'No order for 30 minutes' } },
      { returnDocument: 'after' }
    );
    if (closed) await announceClosed(closed);
  }
}

/** Lets the database itself refuse a second open session on a table. */
async function ensureOneOpenSession() {
  const indexes = await Session.collection.indexes().catch(() => []);
  if (indexes.some((i) => i.name === ONE_OPEN)) return;
  const doubled = await Session.aggregate([{ $match: { status: 'active' } }, { $group: { _id: '$tableId', count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }]);
  if (doubled.length) {
    console.warn(`[Orders] ${doubled.length} table(s) have two open sessions. Settle or end the extra ones in the admin panel; the safety rule starts after that.`);
    return;
  }
  await Session.collection.createIndex({ tableId: 1 }, { name: ONE_OPEN, unique: true, partialFilterExpression: { status: 'active' } });
}

let running = false;

async function runOrderJobs() {
  if (running) return;
  running = true;
  for (const job of [closeEmptySessions, ensureOneOpenSession]) {
    await job().catch((e) => console.error(`[Orders] ${job.name}:`, e.message));
  }
  running = false;
}

function startOrderJobs() {
  if (process.env.ORDER_JOBS === 'off') return;
  setTimeout(runOrderJobs, 10 * 1000).unref();
  setInterval(runOrderJobs, EVERY).unref();
}

module.exports = { closeEmptySessions, ensureOneOpenSession, runOrderJobs, startOrderJobs };
