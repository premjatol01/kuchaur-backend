const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { roleGuard } = require('../middleware/roleGuard');
const { getModules, updateModule, getRestaurantModules, setException, removeException } = require('../controllers/modules');

router.use(protect, roleGuard('super_admin'));

router.get('/', getModules);
router.get('/restaurants/:id', getRestaurantModules);
router.route('/restaurants/:id/:key')
  .put(setException)
  .delete(removeException);
router.patch('/:key', updateModule);

module.exports = router;
