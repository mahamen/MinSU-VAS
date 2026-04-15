const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
const conditionController = require('../controllers/conditionController');
const { isAuthenticated } = require('../middleware/auth');
const multer = require('multer');
const path = require('path');

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '../public/uploads')),
  filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`)
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

router.get('/dashboard',                        isAuthenticated, userController.getDashboard);
router.get('/my-requests',                      isAuthenticated, userController.getMyRequests);
router.get('/my-requests/:id/edit',             isAuthenticated, userController.getEditRequest);
router.get('/my-requests/:id/confirmation',     isAuthenticated, userController.getBookingConfirmation);
router.get('/my-requests/:id/condition/:type',  isAuthenticated, conditionController.getUserReportForm);
router.post('/my-requests/:id/condition/:type', isAuthenticated, conditionController.upload, conditionController.postUserReport);
router.get('/my-requests/:id',                  isAuthenticated, userController.getRequestDetail);
router.post('/my-requests/:id/edit',            isAuthenticated, upload.single('supporting_document'), userController.postEditRequest);
router.post('/my-requests/:id/cancel',          isAuthenticated, userController.postCancelRequest);
router.get('/new-request',                      isAuthenticated, userController.getNewRequest);
router.post('/new-request',                     isAuthenticated, upload.single('supporting_document'), userController.postNewRequest);
router.get('/confirmation/:id',                 isAuthenticated, userController.getConfirmation);
router.get('/venues',                           isAuthenticated, userController.getVenues);
router.get('/profile',                          isAuthenticated, userController.getProfile);
router.post('/profile',                         isAuthenticated, userController.postProfile);
router.get('/change-password',                  isAuthenticated, userController.getChangePassword);
router.post('/change-password',                 isAuthenticated, userController.postChangePassword);
router.post('/notifications/read',              isAuthenticated, userController.markNotificationsRead);

module.exports = router;
