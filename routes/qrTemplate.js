const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { roleGuard } = require('../middleware/roleGuard');
const superAdminOnly = [protect, roleGuard('super_admin')];
const qrTemplateController = require('../controllers/qrTemplate');
const { createUploader } = require('../middleware/upload');

const upload = createUploader('qrcodes');

router.get('/', qrTemplateController.getTemplates);
router.get('/:id', qrTemplateController.getTemplate);
router.post('/', superAdminOnly, upload.single('templateImage'), qrTemplateController.uploadTemplate);
router.put('/:id', superAdminOnly, qrTemplateController.updateTemplate);
router.delete('/:id', superAdminOnly, qrTemplateController.deleteTemplate);

module.exports = router;
