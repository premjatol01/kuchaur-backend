const mongoose = require('mongoose');

const supported = () => {
  const topology = mongoose.connection.client?.topology?.description;
  return Boolean(topology && (topology.setName || topology.type === 'ReplicaSetWithPrimary' || topology.type === 'Sharded'));
};

/**
 * Runs `work(tx)` as one all-or-nothing step and retries it when another request changed the same
 * records. `work` must read what it needs inside. On a single test server without replication,
 * `tx` is null and the steps simply run in order.
 */
async function withTransaction(work) {
  if (!supported()) return work(null);
  const tx = await mongoose.startSession();
  try {
    let result;
    await tx.withTransaction(async () => {
      result = await work(tx);
    });
    return result;
  } finally {
    await tx.endSession();
  }
}

module.exports = { withTransaction };
