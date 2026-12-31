/** The plan details both admin screens need: status, limits and the modules that are on. */
function subscriptionView(access) {
  const { package: pkg } = access;
  return {
    packageId: pkg?._id || null,
    packageName: access.planName,
    description: pkg?.description || '',
    package: pkg ? { _id: pkg._id, id: pkg._id, name: pkg.name, maxTables: access.maxTables, features: access.features, description: pkg.description || '' } : null,
    status: access.status,
    daysRemaining: access.daysRemaining,
    isTrial: Boolean(pkg?.isTrial),
    isExpired: ['expired', 'grace'].includes(access.status),
    isExpiring: access.status === 'expiring',
    isActive: !access.ended,
    // Named for the screens that already read it: time left after the end date.
    isInGraceWindow: access.status === 'grace',
    waitingForProof: access.waitingForProof,
    graceUntil: access.graceUntil,
    isLocked: access.locked,
    maxTables: access.maxTables,
    version: access.version,
    features: access.features,
    modules: access.modules.map(({ key, name, description, group, available, reason, message }) => ({ key, name, description, group, available, reason, message })),
  };
}

module.exports = { subscriptionView };
