const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const conditionController = require('../controllers/conditionController');
const { isAuthenticated, isAdmin } = require('../middleware/auth');
const multer = require('multer');
const path = require('path');

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '../public/uploads')),
  filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`)
});
const upload = multer({ storage });

router.get('/dashboard',                            isAuthenticated, isAdmin, adminController.getDashboard);
router.get('/appointments',                         isAuthenticated, isAdmin, adminController.getAppointments);
router.post('/appointments/bulk-action',             isAuthenticated, isAdmin, adminController.postBulkAction);
router.get('/appointments/:id',                     isAuthenticated, isAdmin, adminController.getAppointmentDetail);
router.post('/appointments/:id/status',             isAuthenticated, isAdmin, adminController.postUpdateStatus);
router.post('/appointments/:id/cancel',             isAuthenticated, isAdmin, adminController.postAdminCancelAppointment);
router.get('/appointments/:id/condition/:type',     isAuthenticated, isAdmin, conditionController.getReportForm);
router.post('/appointments/:id/condition/:type',    isAuthenticated, isAdmin, conditionController.upload, conditionController.postReport);
router.get('/appointments/:id/condition-reports',   isAuthenticated, isAdmin, conditionController.getReports);
router.get('/venues',                               isAuthenticated, isAdmin, adminController.getVenues);
router.post('/venues/add',                          isAuthenticated, isAdmin, upload.single('image'), adminController.postAddVenue);
router.post('/venues/update',                       isAuthenticated, isAdmin, upload.single('image'), adminController.postUpdateVenue);
router.post('/venues/delete/:id',                   isAuthenticated, isAdmin, adminController.postDeleteVenue);
router.get('/venues/:id/availability',              isAuthenticated, isAdmin, adminController.getVenueAvailability);
router.post('/venues/availability/add',             isAuthenticated, isAdmin, adminController.postAddAvailabilitySlot);
router.post('/venues/availability/update',          isAuthenticated, isAdmin, adminController.postUpdateAvailabilitySlot);
router.post('/venues/availability/delete/:slotId',  isAuthenticated, isAdmin, adminController.postDeleteAvailabilitySlot);
router.get('/users',                                isAuthenticated, isAdmin, adminController.getUsers);
router.post('/users/update',                        isAuthenticated, isAdmin, adminController.postUpdateUser);
router.post('/users/delete/:id',                    isAuthenticated, isAdmin, adminController.postDeleteUser);
router.get('/calendar',                             isAuthenticated, isAdmin, adminController.getCalendar);
router.get('/logs',                                 isAuthenticated, isAdmin, adminController.getLogs);
router.get('/reports',                              isAuthenticated, isAdmin, adminController.getReports);
router.get('/announcements',                        isAuthenticated, isAdmin, adminController.getAnnouncements);
router.post('/announcements/send',                  isAuthenticated, isAdmin, adminController.postSendAnnouncement);
router.get('/api/calendar-data',                    isAuthenticated, isAdmin, adminController.getCalendarData);
router.get('/api/venue-slots',                      isAuthenticated, adminController.getVenueSlots);

module.exports = router;
