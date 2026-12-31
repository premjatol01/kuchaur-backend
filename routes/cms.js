const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { roleGuard } = require('../middleware/roleGuard');
const superAdminOnly = [protect, roleGuard('super_admin')];

const {
  getCmsData,
  updateCmsConfig,
  publishWebsite,
  unpublishWebsite,
  updateCmsSection,
  toggleCmsSection
} = require('../controllers/cms');

// Public route to view CMS website data
router.get('/', getCmsData);

// Routes to manage CMS website configuration & sections
router.put('/config', superAdminOnly, updateCmsConfig);
router.post('/publish', superAdminOnly, publishWebsite);
router.post('/unpublish', superAdminOnly, unpublishWebsite);

router.put('/sections/:sectionId', superAdminOnly, updateCmsSection);
router.patch('/sections/:sectionId/toggle', superAdminOnly, toggleCmsSection);

module.exports = router;
