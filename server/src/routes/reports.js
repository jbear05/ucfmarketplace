const express = require('express');
const router  = express.Router();
const { protect } = require('../middleware/auth');
const { reportRules, validate } = require('../middleware/validate');
const { getReasons, createReport } = require('../controllers/reportController');

router.use(protect);

router.get( '/reasons', getReasons);
router.post('/',        reportRules, validate, createReport);

module.exports = router;
