const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { roleGuard } = require('../middleware/roleGuard');
const superAdminOnly = [protect, roleGuard('super_admin')];
const leadController = require('../controllers/lead');

// Basic CRUD
router.get('/', superAdminOnly, leadController.getLeads);
router.post('/', leadController.createLead);
router.get('/:id', superAdminOnly, leadController.getLead);
router.put('/:id', superAdminOnly, leadController.updateLead);

// Specific Actions
router.patch('/:id/stage', superAdminOnly, leadController.changeStage);
router.patch('/:id/status', superAdminOnly, leadController.toggleStatus);
router.patch('/:id/convert', superAdminOnly, leadController.convertLead);

module.exports = router;
