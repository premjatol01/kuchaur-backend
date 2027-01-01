/** What a diner's browser may see. Anyone who scans a table can read this, so no full phone numbers. */
const plain = (doc) => (doc?.toObject ? doc.toObject() : doc);

const maskMobile = (mobile) => {
  const digits = String(mobile || '').replace(/\D/g, '').slice(-10);
  return digits.length === 10 ? `${digits.slice(0, 2)}XXXXXX${digits.slice(-2)}` : null;
};

const publicSession = (doc) => {
  const s = plain(doc);
  if (!s) return null;
  return {
    _id: s._id,
    sessionNumber: s.sessionNumber,
    tableId: s.tableId?._id || s.tableId,
    status: s.status,
    paymentStatus: s.paymentStatus,
    billRequested: Boolean(s.billRequested),
    subtotal: s.subtotal || 0,
    discount: s.discount || 0,
    offerDiscount: s.offerDiscount || 0,
    offerMode: s.offerMode || 'auto',
    gst: s.gst || 0,
    roundOff: s.roundOff || 0,
    total: s.total || 0,
    customerMobile: maskMobile(s.customerMobile),
    // Everyone at a table with a verified number orders on that same session.
    hasVerifiedOwner: Boolean(s.customerMobile && (s.mobileVerified || s.orderIds?.length)),
    appliedOffer: s.appliedOffer || null,
    favorites: s.favorites || [],
    startedAt: s.startedAt,
  };
};

const publicOrder = (doc) => {
  const o = plain(doc);
  if (!o) return null;
  const { customer, customerMobile, ...rest } = o;
  return rest;
};

const publicOrders = (list) => (list || []).map(publicOrder);

/** Cleans any payload that is about to be sent to a table's room. */
const publicPayload = (data) => {
  if (!data || typeof data !== 'object') return data;
  const out = { ...data };
  if (out.session) out.session = publicSession(out.session);
  if (out.order) out.order = publicOrder(out.order);
  if (Array.isArray(out.orders)) out.orders = publicOrders(out.orders);
  if (out.customerMobile) out.customerMobile = maskMobile(out.customerMobile);
  return out;
};

module.exports = { maskMobile, publicSession, publicOrder, publicOrders, publicPayload };
