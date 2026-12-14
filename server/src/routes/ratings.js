const express = require('express');
const router  = express.Router();
const { checkObjectId } = require('../middleware/validateId');

// Malformed IDs get a 400 instead of a CastError 500
router.param('id', checkObjectId);
const { getUserRatings } = require('../controllers/ratingController');

router.get('/user/:id', getUserRatings);

module.exports = router;
