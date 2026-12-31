const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { roleGuard } = require('../middleware/roleGuard');
const { optionalAuth } = require('../middleware/optionalAuth');
const {
  getPackageCatalog,
  getPackages,
  getPackage,
  createPackage,
  updatePackage,
  togglePackageStatus,
  deletePackage,
  getPackageVersions,
} = require('../controllers/packages');

const superAdminOnly = [protect, roleGuard('super_admin')];

router.route('/catalog').get(optionalAuth, getPackageCatalog);

router.route('/')
  .get(optionalAuth, getPackages)
  .post(superAdminOnly, createPackage);

router.route('/:id')
  .get(optionalAuth, getPackage)
  .put(superAdminOnly, updatePackage)
  .delete(superAdminOnly, deletePackage);

router.route('/:id/status')
  .patch(superAdminOnly, togglePackageStatus);

router.route('/:id/versions')
  .get(superAdminOnly, getPackageVersions);

module.exports = router;
