const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { roleGuard } = require('../middleware/roleGuard');
const {
  getPackageCatalog,
  getPackages,
  getPackage,
  updatePackage,
  togglePackageStatus,
} = require('../controllers/packages');

router.route('/catalog').get(getPackageCatalog);

router.route('/')
  .get(getPackages);

router.route('/:id')
  .get(getPackage)
  .put(protect, roleGuard('super_admin'), updatePackage);

router.route('/:id/status')
  .patch(protect, roleGuard('super_admin'), togglePackageStatus);

module.exports = router;
