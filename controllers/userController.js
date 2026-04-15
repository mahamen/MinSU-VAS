const db = require('../config/db');
const moment = require('moment');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const emailService = require('../services/emailService');

// ─── Helper: generate reference ID ───────────────────────────────────────────
const generateRefId = async () => {
  const year = new Date().getFullYear();
  const [rows] = await db.query('SELECT COUNT(*) as count FROM appointments WHERE YEAR(created_at) = ?', [year]);
  return `REQ-${year}-${String(rows[0].count + 1).padStart(3, '0')}`;
};

// ─── Helper: tight conflict check ────────────────────────────────────────────
async function hasConflict(venueId, startDate, endDate, startTime, endTime, excludeId = null) {
  let q = `SELECT id, reference_id, activity_name, start_date, end_date, start_time, end_time
           FROM appointments
           WHERE venue_id = ? AND status NOT IN ('rejected', 'cancelled')
           AND start_date <= ? AND end_date >= ?
           AND start_time < ? AND end_time > ?`;
  const params = [venueId, endDate, startDate, endTime, startTime];
  if (excludeId) { q += ' AND id != ?'; params.push(excludeId); }
  const [rows] = await db.query(q, params);
  return rows;
}

// ─── Helper: add to appointment history ──────────────────────────────────────
async function addHistory(appointmentId, changedBy, action, oldStatus, newStatus, notes) {
  await db.query(
    'INSERT INTO appointment_history (appointment_id, changed_by, action, old_status, new_status, notes) VALUES (?, ?, ?, ?, ?, ?)',
    [appointmentId, changedBy, action, oldStatus || null, newStatus || null, notes || null]
  );
}

// ─── GET Dashboard ────────────────────────────────────────────────────────────
exports.getDashboard = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const [stats] = await db.query(`
      SELECT COUNT(*) as total,
        SUM(CASE WHEN status='approved'  THEN 1 ELSE 0 END) as approved,
        SUM(CASE WHEN status='pending'   THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN status='rejected'  THEN 1 ELSE 0 END) as rejected,
        SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) as cancelled,
        SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) as completed
      FROM appointments WHERE user_id = ?`, [userId]);
    const [recentAppointments] = await db.query(
      `SELECT a.*, v.name as venue_name,
              DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date
       FROM appointments a JOIN venues v ON a.venue_id = v.id
       WHERE a.user_id = ? ORDER BY a.created_at DESC LIMIT 5`, [userId]);
    const [notifications] = await db.query(
      'SELECT * FROM notifications WHERE user_id = ? AND is_read = 0 ORDER BY created_at DESC LIMIT 5', [userId]);
    res.render('user/dashboard', {
      title: 'Dashboard - MinSU VAS', user: req.session.user,
      stats: stats[0], recentAppointments, notifications, messages: req.flash(), moment
    });
  } catch (err) { console.error(err); res.redirect('/'); }
};

// ─── GET My Requests ──────────────────────────────────────────────────────────
exports.getMyRequests = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const { search, status, venue_id, date_from, date_to } = req.query;
    let query = `SELECT a.*, v.name as venue_name,
                        DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date,
                        DATE_FORMAT(a.end_date,   '%Y-%m-%d') as end_date
                 FROM appointments a
                 JOIN venues v ON a.venue_id = v.id WHERE a.user_id = ?`;
    const params = [userId];
    if (search) { query += ' AND (a.activity_name LIKE ? OR a.reference_id LIKE ? OR v.name LIKE ?)'; params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    if (status) { query += ' AND a.status = ?'; params.push(status); }
    if (venue_id) { query += ' AND a.venue_id = ?'; params.push(venue_id); }
    if (date_from) { query += ' AND a.start_date >= ?'; params.push(date_from); }
    if (date_to) { query += ' AND a.end_date <= ?'; params.push(date_to); }
    query += ' ORDER BY a.created_at DESC';
    const [appointments] = await db.query(query, params);
    const [stats] = await db.query(`SELECT COUNT(*) as total,
      SUM(CASE WHEN status='approved' THEN 1 ELSE 0 END) as approved,
      SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) as pending,
      SUM(CASE WHEN status='rejected' THEN 1 ELSE 0 END) as rejected,
      SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) as cancelled
      FROM appointments WHERE user_id = ?`, [userId]);
    const [venues] = await db.query('SELECT * FROM venues ORDER BY name');
    res.render('user/my-requests', {
      title: 'My Requests - MinSU VAS', user: req.session.user,
      appointments, stats: stats[0], venues,
      filters: { search: search || '', status: status || '', venue_id: venue_id || '', date_from: date_from || '', date_to: date_to || '' },
      messages: req.flash(), moment
    });
  } catch (err) { console.error(err); req.flash('error', 'Error loading requests.'); res.redirect('/user/dashboard'); }
};

// ─── GET Request Detail (with audit trail) ────────────────────────────────────
exports.getRequestDetail = async (req, res) => {
  try {
    const [appointments] = await db.query(`
      SELECT a.*, v.name as venue_name, v.location as venue_location, v.capacity as venue_capacity,
             u.full_name, u.email, u.department, u.contact_number, u.requester_type,
             DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date,
             DATE_FORMAT(a.end_date,   '%Y-%m-%d') as end_date
      FROM appointments a JOIN venues v ON a.venue_id = v.id JOIN users u ON a.user_id = u.id
      WHERE a.id = ? AND a.user_id = ?`, [req.params.id, req.session.user.id]);
    if (!appointments.length) { req.flash('error', 'Request not found.'); return res.redirect('/user/my-requests'); }
    const [history] = await db.query(
      `SELECT ah.*, u.full_name as changed_by_name FROM appointment_history ah
       LEFT JOIN users u ON ah.changed_by = u.id
       WHERE ah.appointment_id = ? ORDER BY ah.created_at ASC`, [req.params.id]);
    const [venues] = await db.query("SELECT * FROM venues WHERE status = 'available'");

    // Fetch condition reports
    let conditionReports = { before: null, after: null };
    try {
      const [reports] = await db.query(
        'SELECT * FROM venue_condition_reports WHERE appointment_id = ?', [req.params.id]);
      conditionReports = {
        before: reports.find(r => r.report_type === 'before') || null,
        after:  reports.find(r => r.report_type === 'after')  || null
      };
    } catch (e) { /* table not yet created */ }

    res.render('user/request-detail', {
      title: 'Request Details - MinSU VAS', user: req.session.user,
      appointment: appointments[0], history, venues, conditionReports, messages: req.flash(), moment
    });
  } catch (err) { console.error(err); res.redirect('/user/my-requests'); }
};

// ─── GET Booking Confirmation (print view) ────────────────────────────────────
exports.getBookingConfirmation = async (req, res) => {
  try {
    const [appointments] = await db.query(`
      SELECT a.*, v.name as venue_name, v.location as venue_location, v.capacity as venue_capacity,
             u.full_name, u.email, u.department, u.contact_number, u.requester_type,
             DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date,
             DATE_FORMAT(a.end_date,   '%Y-%m-%d') as end_date
      FROM appointments a JOIN venues v ON a.venue_id = v.id JOIN users u ON a.user_id = u.id
      WHERE a.id = ? AND a.user_id = ?`, [req.params.id, req.session.user.id]);
    if (!appointments.length) { req.flash('error', 'Request not found.'); return res.redirect('/user/my-requests'); }
    const apt = appointments[0];
    if (!['approved', 'completed'].includes(apt.status)) {
      req.flash('error', 'Only approved or completed bookings can be printed.');
      return res.redirect(`/user/my-requests/${req.params.id}`);
    }
    res.render('user/booking-confirmation', {
      title: `Booking Confirmation – ${apt.reference_id}`,
      appointment: apt, moment
    });
  } catch (err) { console.error(err); res.redirect('/user/my-requests'); }
};


exports.getNewRequest = async (req, res) => {
  try {
    const [venues] = await db.query("SELECT * FROM venues WHERE status = 'available'");
    const [userData] = await db.query('SELECT * FROM users WHERE id = ?', [req.session.user.id]);
    res.render('user/new-request', {
      title: 'New Request - MinSU VAS', user: req.session.user, userData: userData[0], venues,
      prefill: { venue_id: req.query.venue || '', date: req.query.date || '', start: req.query.start || '', end: req.query.end || '' },
      messages: req.flash()
    });
  } catch (err) { console.error(err); res.redirect('/user/dashboard'); }
};

// ─── Helper: check if requested time is within admin-defined availability ─────
async function isWithinAvailability(venueId, startDate, startTime, endTime) {
  // If no availability slots defined, allow booking (open venue)
  const [slots] = await db.query(
    'SELECT COUNT(*) as cnt FROM venue_availability WHERE venue_id = ?', [venueId]
  );
  if (slots[0].cnt === 0) return { allowed: true };

  const dayOfWeek = moment(startDate, 'YYYY-MM-DD').day();

  // Check for a date-specific block covering this time
  const [blocked] = await db.query(
    `SELECT id FROM venue_availability
     WHERE venue_id = ? AND specific_date = ? AND is_blocked = 1
     AND start_time <= ? AND end_time >= ?`,
    [venueId, startDate, startTime, endTime]
  );
  if (blocked.length > 0) {
    return { allowed: false, reason: 'This date/time has been blocked by the administration.' };
  }

  // Check date-specific available override first
  const [dateSlots] = await db.query(
    `SELECT * FROM venue_availability
     WHERE venue_id = ? AND specific_date = ? AND is_blocked = 0
     AND start_time <= ? AND end_time >= ?`,
    [venueId, startDate, startTime, endTime]
  );
  if (dateSlots.length > 0) return { allowed: true };

  // Fall back to weekly recurring slots
  const [weeklySlots] = await db.query(
    `SELECT * FROM venue_availability
     WHERE venue_id = ? AND day_of_week = ? AND specific_date IS NULL AND is_blocked = 0
     AND start_time <= ? AND end_time >= ?`,
    [venueId, dayOfWeek, startTime, endTime]
  );
  if (weeklySlots.length > 0) return { allowed: true };

  // No matching slot found
  const [anySlots] = await db.query(
    `SELECT slot_label, start_time, end_time FROM venue_availability
     WHERE venue_id = ? AND is_blocked = 0 AND (day_of_week = ? OR specific_date = ?)
     ORDER BY start_time`,
    [venueId, dayOfWeek, startDate]
  );
  if (anySlots.length === 0) {
    return { allowed: false, reason: `This venue has no available slots on that day. Please choose a different date.` };
  }
  const slotList = anySlots.map(s =>
    `${s.slot_label} (${s.start_time.substring(0,5)} – ${s.end_time.substring(0,5)})`
  ).join(', ');
  return { allowed: false, reason: `Requested time is outside the venue's available hours. Available slots: ${slotList}.` };
}

// ─── POST Submit New Request (with recurring + better conflict check + email) ──
exports.postNewRequest = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const { activity_name, description, appointment_type, appointment_type_other,
            expected_attendees, venue_id, start_date, end_date, start_time, end_time,
            is_recurring, recurrence_type, recurrence_end_date } = req.body;

    // ── 1. Check venue availability hours ────────────────────────────────────
    const availCheck = await isWithinAvailability(venue_id, start_date, start_time, end_time);
    if (!availCheck.allowed) {
      req.flash('error', availCheck.reason);
      return res.redirect('/user/new-request');
    }

    // ── 2. Tight conflict check against existing bookings ────────────────────
    const conflicts = await hasConflict(venue_id, start_date, end_date, start_time, end_time);
    if (conflicts.length > 0) {
      req.flash('error', `Conflict detected with existing booking "${conflicts[0].activity_name}" (${conflicts[0].reference_id}). Please choose a different date or time.`);
      return res.redirect('/user/new-request');
    }

    const refId = await generateRefId();
    const documentPath = req.file ? req.file.filename : null;
    const isRecurring = is_recurring === 'on' ? 1 : 0;
    const groupId = isRecurring ? refId : null; // first booking is the group anchor

    const [result] = await db.query(`
      INSERT INTO appointments (reference_id, user_id, venue_id, activity_name, description,
        appointment_type, appointment_type_other, expected_attendees, start_date, end_date,
        start_time, end_time, supporting_document, is_recurring, recurrence_type,
        recurrence_end_date, recurrence_group_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [refId, userId, venue_id, activity_name, description, appointment_type, appointment_type_other,
       expected_attendees, start_date, end_date, start_time, end_time, documentPath,
       isRecurring, isRecurring ? recurrence_type : null,
       isRecurring ? recurrence_end_date : null, groupId]);

    await addHistory(result.insertId, userId, 'submitted', null, 'pending', 'Request submitted by user.');

    // Create recurring occurrences if applicable
    if (isRecurring && recurrence_end_date && recurrence_type) {
      const intervalWeeks = recurrence_type === 'biweekly' ? 2 : 1;
      let nextStart = moment(start_date).add(intervalWeeks, 'weeks');
      let nextEnd   = moment(end_date).add(intervalWeeks, 'weeks');
      const endLimit = moment(recurrence_end_date);
      while (nextStart.isSameOrBefore(endLimit)) {
        const ocConflicts = await hasConflict(venue_id, nextStart.format('YYYY-MM-DD'), nextEnd.format('YYYY-MM-DD'), start_time, end_time);
        if (ocConflicts.length === 0) {
          const ocRefId = await generateRefId();
          const [ocResult] = await db.query(`
            INSERT INTO appointments (reference_id, user_id, venue_id, activity_name, description,
              appointment_type, appointment_type_other, expected_attendees, start_date, end_date,
              start_time, end_time, supporting_document, is_recurring, recurrence_type,
              recurrence_end_date, recurrence_group_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [ocRefId, userId, venue_id, activity_name, description, appointment_type, appointment_type_other,
             expected_attendees, nextStart.format('YYYY-MM-DD'), nextEnd.format('YYYY-MM-DD'),
             start_time, end_time, documentPath, 1, recurrence_type, recurrence_end_date, groupId]);
          await addHistory(ocResult.insertId, userId, 'submitted', null, 'pending', `Recurring occurrence of ${refId}.`);
        }
        nextStart.add(intervalWeeks, 'weeks');
        nextEnd.add(intervalWeeks, 'weeks');
      }
    }

    await db.query('INSERT INTO activity_logs (user_id, action, description, appointment_id) VALUES (?, ?, ?, ?)',
      [userId, 'SUBMIT_REQUEST', `Submitted ${refId}`, result.insertId]);

    // Notify + email admins
    const [admins] = await db.query("SELECT * FROM users WHERE role = 'admin'");
    const userName = req.session.user.full_name;
    const [venueRow] = await db.query('SELECT name FROM venues WHERE id = ?', [venue_id]);
    const venueName = venueRow[0]?.name || '';

    for (const admin of admins) {
      const [nr] = await db.query(
        'INSERT INTO notifications (user_id, title, message, appointment_id, type) VALUES (?, ?, ?, ?, ?)',
        [admin.id, '📋 New Appointment Request', `${userName} submitted ${refId}: "${activity_name}"`, result.insertId, 'info']);
      if (req.app.locals.pushNotification) {
        req.app.locals.pushNotification(admin.id, {
          id: nr.insertId, title: '📋 New Appointment Request',
          message: `${userName} submitted ${refId}: "${activity_name}"`,
          type: 'info', appointment_id: result.insertId, is_read: 0, created_at: new Date().toISOString()
        });
      }
    }

    // Send confirmation + admin alert emails (non-blocking)
    const aptForEmail = { reference_id: refId, activity_name, start_date, end_date, start_time, end_time, appointment_type, expected_attendees };
    const [userRow] = await db.query('SELECT * FROM users WHERE id = ?', [userId]);
    await emailService.sendSubmissionConfirmation(userRow[0], aptForEmail, venueName);
    await emailService.sendAdminNewRequestEmail(admins, aptForEmail, userName, venueName);

    res.redirect(`/user/confirmation/${result.insertId}`);
  } catch (err) { console.error(err); req.flash('error', 'Error submitting request. Please try again.'); res.redirect('/user/new-request'); }
};

// ─── GET Confirmation ─────────────────────────────────────────────────────────
exports.getConfirmation = async (req, res) => {
  try {
    const [appointments] = await db.query(
      `SELECT a.*, v.name as venue_name,
              DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date,
              DATE_FORMAT(a.end_date,   '%Y-%m-%d') as end_date
       FROM appointments a JOIN venues v ON a.venue_id = v.id
       WHERE a.id = ? AND a.user_id = ?`, [req.params.id, req.session.user.id]);
    if (!appointments.length) return res.redirect('/user/dashboard');
    res.render('user/confirmation', { title: 'Request Submitted - MinSU VAS', user: req.session.user, appointment: appointments[0], moment });
  } catch (err) { console.error(err); res.redirect('/user/dashboard'); }
};

// ─── GET Edit Request Form ────────────────────────────────────────────────────
exports.getEditRequest = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT a.*, v.name as venue_name,
              DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date,
              DATE_FORMAT(a.end_date,   '%Y-%m-%d') as end_date
       FROM appointments a JOIN venues v ON a.venue_id = v.id
       WHERE a.id = ? AND a.user_id = ? AND a.status = 'pending'`, [req.params.id, req.session.user.id]);
    if (!rows.length) { req.flash('error', 'Request not found or cannot be edited.'); return res.redirect('/user/my-requests'); }
    const [venues] = await db.query("SELECT * FROM venues WHERE status = 'available'");
    res.render('user/edit-request', {
      title: 'Edit Request - MinSU VAS', user: req.session.user,
      appointment: rows[0], venues, messages: req.flash()
    });
  } catch (err) { console.error(err); res.redirect('/user/my-requests'); }
};

// ─── POST Edit Request ────────────────────────────────────────────────────────
exports.postEditRequest = async (req, res) => {
  try {
    const { activity_name, description, appointment_type, appointment_type_other,
            expected_attendees, venue_id, start_date, end_date, start_time, end_time } = req.body;
    const aptId = req.params.id;
    const userId = req.session.user.id;

    const [rows] = await db.query(
      "SELECT * FROM appointments WHERE id = ? AND user_id = ? AND status = 'pending'", [aptId, userId]);
    if (!rows.length) { req.flash('error', 'Request not found or cannot be edited.'); return res.redirect('/user/my-requests'); }

    const conflicts = await hasConflict(venue_id, start_date, end_date, start_time, end_time, aptId);
    if (conflicts.length > 0) {
      req.flash('error', `Conflict with "${conflicts[0].activity_name}" (${conflicts[0].reference_id}). Choose a different slot.`);
      return res.redirect(`/user/my-requests/${aptId}/edit`);
    }

    const old = rows[0];
    const documentPath = req.file ? req.file.filename : old.supporting_document;

    await db.query(`UPDATE appointments SET activity_name=?, description=?, appointment_type=?,
      appointment_type_other=?, expected_attendees=?, venue_id=?, start_date=?, end_date=?,
      start_time=?, end_time=?, supporting_document=? WHERE id=?`,
      [activity_name, description, appointment_type, appointment_type_other, expected_attendees,
       venue_id, start_date, end_date, start_time, end_time, documentPath, aptId]);

    const changes = [];
    if (old.activity_name !== activity_name) changes.push(`Activity: "${old.activity_name}" → "${activity_name}"`);
    if (old.start_date !== start_date || old.end_date !== end_date) changes.push(`Date changed`);
    if (old.start_time !== start_time || old.end_time !== end_time) changes.push(`Time changed`);
    if (String(old.venue_id) !== String(venue_id)) changes.push(`Venue changed`);

    await addHistory(aptId, userId, 'edited', 'pending', 'pending', `User edited request. Changes: ${changes.join('; ') || 'Minor updates'}`);
    await db.query('INSERT INTO activity_logs (user_id, action, description, appointment_id) VALUES (?, ?, ?, ?)',
      [userId, 'EDIT_REQUEST', `Edited ${old.reference_id}`, aptId]);

    req.flash('success', 'Request updated successfully.');
    res.redirect(`/user/my-requests/${aptId}`);
  } catch (err) { console.error(err); req.flash('error', 'Error updating request.'); res.redirect('/user/my-requests'); }
};

// ─── POST Cancel Request ──────────────────────────────────────────────────────
exports.postCancelRequest = async (req, res) => {
  try {
    const { cancel_reason } = req.body;
    const aptId = req.params.id;
    const userId = req.session.user.id;

    const [rows] = await db.query(
      "SELECT a.*, v.name as venue_name, u.email, u.full_name FROM appointments a JOIN venues v ON a.venue_id=v.id JOIN users u ON a.user_id=u.id WHERE a.id=? AND a.user_id=? AND a.status IN ('pending','approved')",
      [aptId, userId]);
    if (!rows.length) { req.flash('error', 'Request cannot be cancelled.'); return res.redirect('/user/my-requests'); }

    const apt = rows[0];
    await db.query(
      "UPDATE appointments SET status='cancelled', cancelled_at=NOW(), cancelled_by=?, cancel_reason=? WHERE id=?",
      [userId, cancel_reason || null, aptId]);

    await addHistory(aptId, userId, 'cancelled', apt.status, 'cancelled', cancel_reason || 'Cancelled by user.');
    await db.query('INSERT INTO activity_logs (user_id, action, description, appointment_id) VALUES (?, ?, ?, ?)',
      [userId, 'CANCEL_REQUEST', `Cancelled ${apt.reference_id}`, aptId]);

    // Notify admins
    const [admins] = await db.query("SELECT * FROM users WHERE role='admin'");
    for (const admin of admins) {
      const [nr] = await db.query(
        'INSERT INTO notifications (user_id, title, message, appointment_id, type) VALUES (?, ?, ?, ?, ?)',
        [admin.id, '🚫 Request Cancelled', `${apt.full_name} cancelled ${apt.reference_id}: "${apt.activity_name}"`, aptId, 'warning']);
      if (req.app.locals.pushNotification) req.app.locals.pushNotification(admin.id, { id: nr.insertId, title: '🚫 Request Cancelled', message: `${apt.full_name} cancelled ${apt.reference_id}`, type: 'warning', appointment_id: parseInt(aptId), is_read: 0, created_at: new Date().toISOString() });
    }

    // Send cancellation email
    await emailService.sendCancellationEmail({ email: apt.email, full_name: apt.full_name }, apt, apt.venue_name, cancel_reason);

    req.flash('success', 'Request cancelled successfully.');
    res.redirect('/user/my-requests');
  } catch (err) { console.error(err); req.flash('error', 'Error cancelling request.'); res.redirect('/user/my-requests'); }
};

// ─── GET Venues ───────────────────────────────────────────────────────────────
exports.getVenues = async (req, res) => {
  try {
    const [venues] = await db.query('SELECT * FROM venues ORDER BY name');
    const selectedVenueId = req.query.venue || venues[0]?.id;
    const [selectedVenue] = await db.query('SELECT * FROM venues WHERE id = ?', [selectedVenueId]);
    const month = req.query.month || moment().format('YYYY-MM');
    const [bookedDates] = await db.query(
      `SELECT DATE_FORMAT(start_date, '%Y-%m-%d') as start_date,
              DATE_FORMAT(end_date,   '%Y-%m-%d') as end_date,
              start_time, end_time, activity_name FROM appointments
       WHERE venue_id = ? AND status IN ('approved','completed')
       AND DATE_FORMAT(start_date, '%Y-%m') = ?`,
      [selectedVenueId, month]);
    res.render('user/venues', {
      title: 'Venues - MinSU VAS', user: req.session.user,
      venues, selectedVenue: selectedVenue[0] || null, bookedDates,
      currentMonth: month, messages: req.flash(), moment
    });
  } catch (err) { console.error(err); res.redirect('/user/dashboard'); }
};

// ─── GET Profile ──────────────────────────────────────────────────────────────
exports.getProfile = async (req, res) => {
  try {
    const [users] = await db.query('SELECT * FROM users WHERE id = ?', [req.session.user.id]);
    res.render('user/profile', { title: 'Profile - MinSU VAS', user: req.session.user, userData: users[0], messages: req.flash() });
  } catch (err) { console.error(err); res.redirect('/user/dashboard'); }
};

// ─── POST Update Profile ──────────────────────────────────────────────────────
exports.postProfile = async (req, res) => {
  try {
    const { full_name, contact_number, department, requester_type, student_type, staff_type } = req.body;
    await db.query(`UPDATE users SET full_name=?, contact_number=?, department=?, requester_type=?, student_type=?, staff_type=? WHERE id=?`,
      [full_name, contact_number, department, requester_type,
       requester_type === 'student' ? student_type : null,
       requester_type === 'staff' ? staff_type : null,
       req.session.user.id]);
    req.session.user.full_name = full_name;
    req.flash('success', 'Profile updated successfully.');
    res.redirect('/user/profile');
  } catch (err) { console.error(err); req.flash('error', 'Error updating profile.'); res.redirect('/user/profile'); }
};

// ─── GET Change Password ──────────────────────────────────────────────────────
exports.getChangePassword = async (req, res) => {
  res.render('user/change-password', { title: 'Change Password - MinSU VAS', user: req.session.user, messages: req.flash() });
};

// ─── POST Change Password ─────────────────────────────────────────────────────
exports.postChangePassword = async (req, res) => {
  try {
    const { current_password, new_password, confirm_password } = req.body;
    if (new_password !== confirm_password) { req.flash('error', 'New passwords do not match.'); return res.redirect('/user/change-password'); }
    if (new_password.length < 8) { req.flash('error', 'New password must be at least 8 characters.'); return res.redirect('/user/change-password'); }
    const [users] = await db.query('SELECT * FROM users WHERE id = ?', [req.session.user.id]);
    if (!users.length) { req.flash('error', 'User not found.'); return res.redirect('/user/change-password'); }
    const isMatch = await bcrypt.compare(current_password, users[0].password);
    if (!isMatch) { req.flash('error', 'Current password is incorrect.'); return res.redirect('/user/change-password'); }
    const hashed = await bcrypt.hash(new_password, 10);
    await db.query('UPDATE users SET password = ? WHERE id = ?', [hashed, req.session.user.id]);
    await db.query('INSERT INTO activity_logs (user_id, action, description) VALUES (?, ?, ?)',
      [req.session.user.id, 'PASSWORD_CHANGE', `User ${req.session.user.full_name} changed password`]);
    req.flash('success', 'Password changed successfully!');
    res.redirect('/user/profile');
  } catch (err) { console.error(err); req.flash('error', 'Server error.'); res.redirect('/user/change-password'); }
};

// ─── POST Mark Notifications Read ────────────────────────────────────────────
exports.markNotificationsRead = async (req, res) => {
  try {
    await db.query('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [req.session.user.id]);
    res.json({ success: true });
  } catch (err) { res.json({ success: false }); }
};
