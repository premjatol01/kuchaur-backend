const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { roleGuard } = require('../middleware/roleGuard');
const billing = require('../controllers/billing');

router.use(protect, roleGuard('super_admin'));

router.get('/summary', billing.getSummary);
router.get('/payments', billing.getPayments);
router.get('/history/:restaurantId', billing.getHistory);
router.put('/settings', billing.updateSettings);
router.post('/test-razorpay', billing.testRazorpay);
router.post('/quote', billing.getQuote);

router.route('/invoices')
  .get(billing.getInvoices)
  .post(billing.createCustomInvoice);
router.get('/invoices/:id', billing.getInvoice);
router.post('/invoices/:id/pay', billing.markPaid);
router.post('/invoices/:id/void', billing.voidInvoice);
router.post('/invoices/:id/link', billing.getLink);
router.post('/invoices/:id/check', billing.checkPayment);

module.exports = router;
