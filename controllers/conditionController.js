const db = require('../config/db');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { sendCompletionEmail } = require('../services/emailService');

// Multer setup for condition report photos
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '../public/uploads/conditions');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    cb(null, `condition_${Date.now()}${path.extname(file.originalname)}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|webp/;
    cb(null, allowed.test(path.extname(file.originalname).toLowerCase()));
  }
});

exports.upload = upload.array('photos'); // unlimited photos

// GET — show condition report form
exports.getReportForm = async (req, res) => {
  try {
    const { id, type } = req.params; // type = 'before' or 'after'
    const adminId = req.session.user.id;

    const [[apt]] = await db.query(`
      SELECT a.*, v.name as venue_name, u.full_name, DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date, DATE_FORMAT(a.end_date, '%Y-%m-%d') as end_date
      FROM appointments a
      JOIN venues v ON a.venue_id = v.id
      JOIN users u ON a.user_id = u.id
      WHERE a.id = ?`, [id]);

    if (!apt) { req.flash('error', 'Appointment not found.'); return res.redirect('/admin/appointments'); }
    if (apt.status !== 'approved') { req.flash('error', 'Only approved appointments can have condition reports.'); return res.redirect(`/admin/appointments/${id}`); }

    // Check if report of this type already exists
    const [[existing]] = await db.query(
      'SELECT * FROM venue_condition_reports WHERE appointment_id = ? AND report_type = ?', [id, type]);

    res.render('admin/condition-report', {
      title: `${type === 'before' ? 'Before' : 'After'} Event Condition Report — MinSU VAS`,
      user: req.session.user,
      apt, type, existing,
      messages: req.flash(),
      moment: require('moment')
    });
  } catch (err) {
    console.error(err);
    res.redirect('/admin/appointments');
  }
};

// POST — submit condition report
exports.postReport = async (req, res) => {
  try {
    const { id, type } = req.params;
    const { condition_rating, notes, has_damage, damage_details } = req.body;
    const adminId = req.session.user.id;
    const newPhotos = req.files && req.files.length > 0
      ? req.files.map(f => `conditions/${f.filename}`).join(',')
      : null;

    const [[apt]] = await db.query('SELECT * FROM appointments WHERE id = ?', [id]);
    if (!apt) { req.flash('error', 'Appointment not found.'); return res.redirect('/admin/appointments'); }

    // Check if a report of this type already exists
    const [[existing]] = await db.query(
      'SELECT id FROM venue_condition_reports WHERE appointment_id = ? AND report_type = ?', [id, type]);

    if (existing) {
      // Use the existing_photos value sent from the form (user may have removed some)
      const keptPhotos = req.body.existing_photos || '';
      const allPhotos = newPhotos
        ? (keptPhotos ? keptPhotos + ',' + newPhotos : newPhotos)
        : keptPhotos || null;
      await db.query(`
        UPDATE venue_condition_reports SET condition_rating=?, notes=?, has_damage=?, damage_details=?,
        reported_by=?, photo=?
        WHERE appointment_id=? AND report_type=?`,
        [condition_rating, notes || null, has_damage ? 1 : 0, damage_details || null, adminId, allPhotos, id, type]);
    } else {
      await db.query(`
        INSERT INTO venue_condition_reports (appointment_id, reported_by, report_type, condition_rating, notes, photo, has_damage, damage_details)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, adminId, type, condition_rating, notes || null, newPhotos, has_damage ? 1 : 0, damage_details || null]);
    }

    // Check if both before AND after reports now exist → auto-complete
    const [[{ cnt }]] = await db.query(
      `SELECT COUNT(DISTINCT report_type) as cnt FROM venue_condition_reports WHERE appointment_id = ?`, [id]);

    if (cnt >= 2 && apt.status === 'approved') {
      await db.query("UPDATE appointments SET status='completed' WHERE id=?", [id]);
      await db.query(
        'INSERT INTO appointment_history (appointment_id, changed_by, action, old_status, new_status, notes) VALUES (?,?,?,?,?,?)',
        [id, adminId, 'completed', 'approved', 'completed', 'Both condition reports submitted. Booking marked as completed.']);
      await db.query('INSERT INTO activity_logs (user_id, action, description, appointment_id) VALUES (?,?,?,?)',
        [adminId, 'COMPLETED', `Booking ${apt.reference_id} marked as completed after both condition reports submitted.`, id]);

      // Notify the user (in-app)
      await db.query(
        'INSERT INTO notifications (user_id, title, message, type, appointment_id) VALUES (?,?,?,?,?)',
        [apt.user_id, '✅ Booking Completed', `Your booking ${apt.reference_id} has been marked as completed. Thank you!`, 'success', id]);

      if (req.app.locals.pushNotification)
        req.app.locals.pushNotification(apt.user_id, {
          title: '✅ Booking Completed',
          message: `${apt.reference_id} has been completed.`,
          type: 'success', appointment_id: parseInt(id)
        });

      // Send completion email
      const [[userRow]] = await db.query('SELECT * FROM users WHERE id = ?', [apt.user_id]);
      const [[venueRow]] = await db.query('SELECT name FROM venues WHERE id = ?', [apt.venue_id]);
      const [[afterReport]] = await db.query(
        "SELECT has_damage FROM venue_condition_reports WHERE appointment_id = ? AND report_type = 'after'", [id]);
      const hasDamage = afterReport?.has_damage || false;
      await sendCompletionEmail(userRow, apt, venueRow?.name || '', hasDamage);

      req.flash('success', `${type === 'after' ? 'After' : 'Before'} report saved. Both reports complete — booking marked as Completed!`);
    } else {
      req.flash('success', `${type === 'before' ? 'Before' : 'After'}-event condition report saved successfully.`);
    }

    await db.query('INSERT INTO activity_logs (user_id, action, description, appointment_id) VALUES (?,?,?,?)',
      [adminId, 'CONDITION_REPORT', `Admin submitted ${type}-event condition report for ${apt.reference_id}`, id]);

    res.redirect(`/admin/appointments/${id}`);
  } catch (err) {
    console.error(err);
    req.flash('error', 'Failed to save condition report.');
    res.redirect(`/admin/appointments/${req.params.id}`);
  }
};

// GET — view both reports for an appointment
exports.getReports = async (req, res) => {
  try {
    const { id } = req.params;
    const [[apt]] = await db.query(`
      SELECT a.*, v.name as venue_name, u.full_name, DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date, DATE_FORMAT(a.end_date, '%Y-%m-%d') as end_date
      FROM appointments a JOIN venues v ON a.venue_id = v.id JOIN users u ON a.user_id = u.id
      WHERE a.id = ?`, [id]);

    const [reports] = await db.query(`
      SELECT r.*, u.full_name as reporter_name
      FROM venue_condition_reports r JOIN users u ON r.reported_by = u.id
      WHERE r.appointment_id = ? ORDER BY r.report_type ASC`, [id]);

    const before = reports.find(r => r.report_type === 'before') || null;
    const after  = reports.find(r => r.report_type === 'after')  || null;

    res.render('admin/condition-view', {
      title: `Condition Reports — ${apt?.reference_id}`,
      user: req.session.user,
      apt, before, after,
      messages: req.flash(),
      moment: require('moment')
    });
  } catch (err) {
    console.error(err);
    res.redirect('/admin/appointments');
  }
};

// ─── USER SIDE ────────────────────────────────────────────────────────────────

// GET — user condition report form
exports.getUserReportForm = async (req, res) => {
  try {
    const { id, type } = req.params;
    const userId = req.session.user.id;

    const [[apt]] = await db.query(`
      SELECT a.*, v.name as venue_name, DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date, DATE_FORMAT(a.end_date, '%Y-%m-%d') as end_date
      FROM appointments a JOIN venues v ON a.venue_id = v.id
      WHERE a.id = ? AND a.user_id = ?`, [id, userId]);

    if (!apt) { req.flash('error', 'Request not found.'); return res.redirect('/user/my-requests'); }
    if (apt.status !== 'approved') { req.flash('error', 'Only approved bookings can have condition reports.'); return res.redirect(`/user/my-requests/${id}`); }

    const [[existing]] = await db.query(
      'SELECT * FROM venue_condition_reports WHERE appointment_id = ? AND report_type = ? AND reported_by = ?',
      [id, type, userId]);

    res.render('user/condition-report', {
      title: `${type === 'before' ? 'Before' : 'After'} Event Report — MinSU VAS`,
      user: req.session.user,
      apt, type, existing,
      messages: req.flash(),
      moment: require('moment')
    });
  } catch (err) {
    console.error(err);
    res.redirect('/user/my-requests');
  }
};

// POST — user submits condition report
exports.postUserReport = async (req, res) => {
  try {
    const { id, type } = req.params;
    const userId = req.session.user.id;
    const { condition_rating, notes, has_damage, damage_details } = req.body;
    const photo = req.file ? `conditions/${req.file.filename}` : null;
    const newPhotos = req.files && req.files.length > 0
      ? req.files.map(f => `conditions/${f.filename}`).join(',')
      : null;

    const [[apt]] = await db.query(
      'SELECT * FROM appointments WHERE id = ? AND user_id = ?', [id, userId]);
    if (!apt) { req.flash('error', 'Request not found.'); return res.redirect('/user/my-requests'); }
    if (apt.status !== 'approved') { req.flash('error', 'Only approved bookings can have condition reports.'); return res.redirect(`/user/my-requests/${id}`); }

    // Check if report of this type already exists
    const [[existing]] = await db.query(
      'SELECT id, photo FROM venue_condition_reports WHERE appointment_id = ? AND report_type = ?', [id, type]);

    if (existing) {
      const keptPhotos = req.body.existing_photos || '';
      const allPhotos = newPhotos
        ? (keptPhotos ? keptPhotos + ',' + newPhotos : newPhotos)
        : keptPhotos || null;
      await db.query(`
        UPDATE venue_condition_reports SET condition_rating=?, notes=?, has_damage=?, damage_details=?,
        reported_by=?, photo=?
        WHERE appointment_id=? AND report_type=?`,
        [condition_rating, notes || null, has_damage ? 1 : 0, damage_details || null, userId, allPhotos, id, type]);
    } else {
      await db.query(`
        INSERT INTO venue_condition_reports (appointment_id, reported_by, report_type, condition_rating, notes, photo, has_damage, damage_details)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, userId, type, condition_rating, notes || null, newPhotos, has_damage ? 1 : 0, damage_details || null]);
    }

    // Check if both before AND after reports now exist → auto-complete
    const [[{ cnt }]] = await db.query(
      'SELECT COUNT(DISTINCT report_type) as cnt FROM venue_condition_reports WHERE appointment_id = ?', [id]);

    if (cnt >= 2 && apt.status === 'approved') {
      await db.query("UPDATE appointments SET status='completed' WHERE id=?", [id]);
      await db.query(
        'INSERT INTO appointment_history (appointment_id, changed_by, action, old_status, new_status, notes) VALUES (?,?,?,?,?,?)',
        [id, userId, 'completed', 'approved', 'completed', 'Both condition reports submitted. Booking marked as completed.']);
      await db.query(
        'INSERT INTO activity_logs (user_id, action, description, appointment_id) VALUES (?,?,?,?)',
        [userId, 'COMPLETED', `Booking ${apt.reference_id} marked as completed after both condition reports submitted.`, id]);
      await db.query(
        'INSERT INTO notifications (user_id, title, message, type, appointment_id) VALUES (?,?,?,?,?)',
        [apt.user_id, '✅ Booking Completed', `Your booking ${apt.reference_id} has been marked as completed. Thank you!`, 'success', id]);
      if (req.app.locals.pushNotification)
        req.app.locals.pushNotification(apt.user_id, {
          title: '✅ Booking Completed', message: `${apt.reference_id} has been completed.`,
          type: 'success', appointment_id: parseInt(id)
        });
      const [[userRow]] = await db.query('SELECT * FROM users WHERE id = ?', [apt.user_id]);
      const [[venueRow]] = await db.query('SELECT name FROM venues WHERE id = ?', [apt.venue_id]);
      const [[afterReport]] = await db.query(
        "SELECT has_damage FROM venue_condition_reports WHERE appointment_id = ? AND report_type = 'after'", [id]);
      await sendCompletionEmail(userRow, apt, venueRow?.name || '', afterReport?.has_damage || false);
      req.flash('success', 'Both reports submitted! Booking has been marked as Completed.');
      return res.redirect(`/user/my-requests/${id}`);
    }

    // Log the condition report submission
    await db.query('INSERT INTO activity_logs (user_id, action, description, appointment_id) VALUES (?,?,?,?)',
      [userId, 'CONDITION_REPORT', `${req.session.user.full_name} submitted ${type}-event condition report for ${apt.reference_id}`, id]);

    // Notify admin that a report was submitted
    const [[admin]] = await db.query("SELECT id FROM users WHERE role='admin' LIMIT 1");
    if (admin) {
      await db.query(
        'INSERT INTO notifications (user_id, title, message, type, appointment_id) VALUES (?,?,?,?,?)',
        [admin.id, '📋 Condition Report Submitted',
         `${req.session.user.full_name} submitted the ${type}-event condition report for ${apt.reference_id}.`,
         'info', id]);
      if (req.app.locals.pushNotification)
        req.app.locals.pushNotification(admin.id, {
          title: '📋 Condition Report Submitted',
          message: `${type}-event report submitted for ${apt.reference_id}`,
          type: 'info', appointment_id: parseInt(id)
        });
    }

    req.flash('success', `${type === 'before' ? 'Before' : 'After'}-event condition report submitted successfully.`);
    res.redirect(`/user/my-requests/${id}`);
  } catch (err) {
    console.error(err);
    req.flash('error', 'Failed to save condition report.');
    res.redirect(`/user/my-requests/${req.params.id}`);
  }
};
