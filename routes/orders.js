const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissionGuard');
const { requireFeature } = require('../middleware/featureGuard');
const {
  getPublicTableSession,
  placePublicOrder,
  syncCustomerToSession,
  toggleSessionFavorite,
  requestWaiter,
  getAdminOrders,
  getAdminSessions,
  createAdminManualOrder,
  updateOrderStatus,
  updateItemStatus,
  cancelOrderItems,
  changePublicTableSession,
  serveAllInSession,
  markSessionPaid,
  endSessionDirectly,
  requestBillSession,
  acknowledgeWaiter,
  chooseSessionOffer,
  refundSession,
  correctSessionPayment
} = require('../controllers/orders');

// ─── Public routes (Customer QR Order Portal) ──────────────────────────────
router.get('/public/session/:subdomain/:tableId', getPublicTableSession);
router.post('/public/place-order', placePublicOrder);
router.post('/public/change-table', changePublicTableSession);
router.post('/public/session/sync-customer', syncCustomerToSession);
router.post('/public/session/favorite', toggleSessionFavorite);
router.post('/public/session/offer', chooseSessionOffer);
router.post('/public/request-waiter', requestWaiter);

// ─── Protected routes (Restaurant Admin) ──────────────────────────────────
router.use(protect, requireFeature('live_orders'));

router.get('/', getAdminOrders);
router.get('/sessions', getAdminSessions);

const serve = requirePermission('orders_manage', 'table_sessions', 'billing_settle');
const settle = requirePermission('billing_settle');

router.post('/manual', requirePermission('table_sessions', 'orders_manage', 'billing_settle'), createAdminManualOrder);
router.put('/:id/status', serve, updateOrderStatus);
router.put('/:id/items/:itemId/status', serve, updateItemStatus);
router.post('/:id/cancel', requirePermission('orders_manage'), cancelOrderItems);
router.post('/sessions/:sessionId/serve-all', serve, serveAllInSession);
router.post('/sessions/:sessionId/bill', serve, requestBillSession);
router.post('/sessions/:sessionId/pay', settle, markSessionPaid);
router.post('/sessions/:sessionId/end', requirePermission('table_sessions', 'billing_settle'), endSessionDirectly);
router.post('/sessions/:sessionId/refund', settle, refundSession);
router.put('/sessions/:sessionId/payment-method', settle, correctSessionPayment);
router.post('/waiter/acknowledge', requirePermission('waiter_handler', 'table_sessions', 'orders_manage'), acknowledgeWaiter);

module.exports = router;
