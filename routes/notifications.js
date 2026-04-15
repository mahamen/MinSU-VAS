const express = require('express');
const router = express.Router();
const notifController = require('../controllers/notificationController');
const { isAuthenticated } = require('../middleware/auth');

// Full page
router.get('/',              isAuthenticated, notifController.getNotificationsPage);
// API – dropdown data
router.get('/data',          isAuthenticated, notifController.getDropdown);
// Actions
router.post('/read/:id',     isAuthenticated, notifController.markOneRead);
router.post('/read-all',     isAuthenticated, notifController.markAllRead);
router.post('/delete/:id',   isAuthenticated, notifController.deleteOne);
router.post('/delete-read',  isAuthenticated, notifController.deleteAllRead);

module.exports = router;
