const db = require('../config/db');
const moment = require('moment');
const bcrypt = require('bcryptjs');
const emailService = require('../services/emailService');

async function addHistory(appointmentId, changedBy, action, oldStatus, newStatus, notes) {
  await db.query(
    'INSERT INTO appointment_history (appointment_id, changed_by, action, old_status, new_status, notes) VALUES (?, ?, ?, ?, ?, ?)',
    [appointmentId, changedBy, action, oldStatus || null, newStatus || null, notes || null]
  );
}



// GET Admin Dashboard
exports.getDashboard = async (req, res) => {
  try {
    const [stats] = await db.query(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status = 'pending'   THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN status = 'approved'  THEN 1 ELSE 0 END) as approved,
        SUM(CASE WHEN status = 'rejected'  THEN 1 ELSE 0 END) as rejected,
        SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed
      FROM appointments`);

    const [pendingRequests] = await db.query(`
      SELECT a.*, v.name as venue_name, u.full_name, u.email, u.department, u.requester_type,
             DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date
      FROM appointments a
      JOIN venues v ON a.venue_id = v.id
      JOIN users u ON a.user_id = u.id
      WHERE a.status = 'pending'
      ORDER BY a.created_at DESC LIMIT 10`);

    const [venues] = await db.query('SELECT * FROM venues');

    const [recentLogs] = await db.query(`
      SELECT al.*, u.full_name 
      FROM activity_logs al 
      LEFT JOIN users u ON al.user_id = u.id 
      ORDER BY al.created_at DESC LIMIT 10`);

    const [upcomingEvents] = await db.query(`
      SELECT a.*, v.name as venue_name,
             DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date
      FROM appointments a 
      JOIN venues v ON a.venue_id = v.id 
      WHERE a.status IN ('approved','completed') AND a.start_date >= CURDATE()
      ORDER BY a.start_date ASC LIMIT 10`);

    // First pending request details
    let featuredRequest = null;
    if (pendingRequests.length > 0) {
      const [featured] = await db.query(`
        SELECT a.*, v.name as venue_name, v.location as venue_location,
               u.full_name, u.email, u.department, u.requester_type, u.contact_number
        FROM appointments a
        JOIN venues v ON a.venue_id = v.id
        JOIN users u ON a.user_id = u.id
        WHERE a.id = ?`, [pendingRequests[0].id]);
      featuredRequest = featured[0];
    }

    res.render('admin/dashboard', {
      title: 'Admin Dashboard - MinSU VAS',
      user: req.session.user,
      stats: stats[0],
      pendingRequests,
      featuredRequest,
      venues,
      recentLogs,
      upcomingEvents,
      messages: req.flash(),
      moment
    });
  } catch (err) {
    console.error(err);
    res.render('admin/dashboard', { title: 'Dashboard', user: req.session.user, error: err.message, moment });
  }
};

// GET All Appointments
exports.getAppointments = async (req, res) => {
  try {
    const { search, status, venue_id, date_from, date_to } = req.query;
    let query = `SELECT a.*, v.name as venue_name, u.full_name, u.email, u.department, u.requester_type,
                        DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date,
                        DATE_FORMAT(a.end_date,   '%Y-%m-%d') as end_date
                 FROM appointments a JOIN venues v ON a.venue_id = v.id JOIN users u ON a.user_id = u.id WHERE 1=1`;
    const params = [];

    if (search) { query += ' AND (a.activity_name LIKE ? OR a.reference_id LIKE ? OR u.full_name LIKE ?)'; params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    if (status) { query += ' AND a.status = ?'; params.push(status); }
    if (venue_id) { query += ' AND a.venue_id = ?'; params.push(venue_id); }
    if (date_from) { query += ' AND a.start_date >= ?'; params.push(date_from); }
    if (date_to) { query += ' AND a.end_date <= ?'; params.push(date_to); }
    query += ' ORDER BY a.created_at DESC';

    const [appointments] = await db.query(query, params);
    const [venues] = await db.query('SELECT * FROM venues');

    res.render('admin/appointments', {
      title: 'Appointments - MinSU VAS',
      user: req.session.user,
      appointments,
      venues,
      filters: { search, status, venue_id, date_from, date_to },
      messages: req.flash(),
      moment
    });
  } catch (err) {
    console.error(err);
    req.flash('error', 'Error loading appointments.');
    res.redirect('/admin/dashboard');
  }
};

// GET Single Appointment (Admin View)
exports.getAppointmentDetail = async (req, res) => {
  try {
    const [appointments] = await db.query(`
      SELECT a.*, v.name as venue_name, v.location as venue_location, v.capacity as venue_capacity,
             u.full_name, u.email, u.department, u.requester_type, u.student_type, u.staff_type, u.contact_number,
             DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date,
             DATE_FORMAT(a.end_date,   '%Y-%m-%d') as end_date
      FROM appointments a
      JOIN venues v ON a.venue_id = v.id
      JOIN users u ON a.user_id = u.id
      WHERE a.id = ?`, [req.params.id]);

    if (!appointments.length) {
      req.flash('error', 'Appointment not found.');
      return res.redirect('/admin/appointments');
    }

    // Check for conflicts
    const apt = appointments[0];
    const [conflicts] = await db.query(`
      SELECT a.*, v.name as venue_name,
             DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date,
             DATE_FORMAT(a.end_date,   '%Y-%m-%d') as end_date
      FROM appointments a 
      JOIN venues v ON a.venue_id = v.id
      WHERE a.venue_id = ? AND a.id != ? AND a.status NOT IN ('rejected', 'cancelled')
      AND NOT (a.end_date < ? OR a.start_date > ?)`,
      [apt.venue_id, apt.id, apt.start_date, apt.end_date]);

    // Fetch condition reports (table may not exist if migration hasn't run)
    let conditionReports = { before: null, after: null };
    try {
      const [reports] = await db.query(
        'SELECT * FROM venue_condition_reports WHERE appointment_id = ?', [apt.id]);
      conditionReports = {
        before: reports.find(r => r.report_type === 'before') || null,
        after:  reports.find(r => r.report_type === 'after')  || null
      };
    } catch (e) {
      // Table doesn't exist yet — run venue_condition_migration.sql
    }

    res.render('admin/appointment-detail', {
      title: 'Appointment Detail - MinSU VAS',
      user: req.session.user,
      appointment: apt,
      conflicts,
      conditionReports,
      messages: req.flash(),
      moment
    });
  } catch (err) {
    console.error(err);
    res.redirect('/admin/appointments');
  }
};

// POST Approve/Reject Appointment
exports.postUpdateStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, admin_remarks } = req.body;

    const [appointments] = await db.query(
      `SELECT a.*, v.name as venue_name, u.email, u.full_name as user_name
       FROM appointments a JOIN venues v ON a.venue_id=v.id JOIN users u ON a.user_id=u.id
       WHERE a.id = ?`, [id]);
    if (!appointments.length) { req.flash('error', 'Appointment not found.'); return res.redirect('/admin/appointments'); }
    const apt = appointments[0];

    await db.query('UPDATE appointments SET status = ?, admin_remarks = ? WHERE id = ?', [status, admin_remarks, id]);

    const isApproved = status === 'approved';
    const title   = isApproved ? '✅ Appointment Approved!' : '❌ Appointment Rejected';
    const message = isApproved
      ? `Your request ${apt.reference_id} for "${apt.activity_name}" has been approved. You're all set!`
      : `Your request ${apt.reference_id} for "${apt.activity_name}" was rejected. Remarks: ${admin_remarks}`;
    const type = isApproved ? 'success' : 'danger';

    const [notifResult] = await db.query(
      'INSERT INTO notifications (user_id, title, message, appointment_id, type) VALUES (?, ?, ?, ?, ?)',
      [apt.user_id, title, message, id, type]);
    if (req.app.locals.pushNotification) {
      req.app.locals.pushNotification(apt.user_id, {
        id: notifResult.insertId, title, message, type,
        appointment_id: parseInt(id), is_read: 0, created_at: new Date().toISOString()
      });
    }

    // Audit trail
    await addHistory(id, req.session.user.id, isApproved ? 'approved' : 'rejected',
      apt.status, status, admin_remarks || null);

    await db.query('INSERT INTO activity_logs (user_id, action, description, appointment_id) VALUES (?, ?, ?, ?)',
      [req.session.user.id, status.toUpperCase(), `Admin ${status} ${apt.reference_id}`, id]);

    // Send email (non-blocking)
    const aptForEmail = { ...apt, admin_remarks };
    if (isApproved) await emailService.sendApprovalEmail({ email: apt.email, full_name: apt.user_name }, aptForEmail, apt.venue_name);
    else await emailService.sendRejectionEmail({ email: apt.email, full_name: apt.user_name }, aptForEmail, apt.venue_name);

    req.flash('success', `Appointment ${status} successfully.`);
    res.redirect('/admin/appointments');
  } catch (err) { console.error(err); req.flash('error', 'Error updating appointment.'); res.redirect('/admin/appointments'); }
};

// POST Admin Cancel Appointment
exports.postAdminCancelAppointment = async (req, res) => {
  try {
    const { id } = req.params;
    const { cancel_reason } = req.body;
    const [rows] = await db.query(
      `SELECT a.*, v.name as venue_name, u.email, u.full_name as user_name
       FROM appointments a JOIN venues v ON a.venue_id=v.id JOIN users u ON a.user_id=u.id
       WHERE a.id=? AND a.status IN ('pending','approved')`, [id]);
    if (!rows.length) { req.flash('error', 'Cannot cancel this appointment.'); return res.redirect('/admin/appointments'); }
    const apt = rows[0];
    await db.query("UPDATE appointments SET status='cancelled', cancelled_at=NOW(), cancelled_by=?, cancel_reason=? WHERE id=?",
      [req.session.user.id, cancel_reason || null, id]);
    await addHistory(id, req.session.user.id, 'cancelled', apt.status, 'cancelled', `Cancelled by admin: ${cancel_reason || 'No reason given'}`);
    await db.query('INSERT INTO activity_logs (user_id, action, description, appointment_id) VALUES (?, ?, ?, ?)',
      [req.session.user.id, 'ADMIN_CANCEL', `Admin cancelled ${apt.reference_id}`, id]);

    // Notify user
    const [nr] = await db.query(
      'INSERT INTO notifications (user_id, title, message, appointment_id, type) VALUES (?, ?, ?, ?, ?)',
      [apt.user_id, '🚫 Appointment Cancelled by Admin', `Your request ${apt.reference_id} has been cancelled by the administration. Reason: ${cancel_reason || 'See admin for details.'}`, id, 'warning']);
    if (req.app.locals.pushNotification) req.app.locals.pushNotification(apt.user_id, { id: nr.insertId, title: '🚫 Appointment Cancelled by Admin', message: `${apt.reference_id} was cancelled.`, type: 'warning', appointment_id: parseInt(id), is_read: 0, created_at: new Date().toISOString() });
    await emailService.sendCancellationEmail({ email: apt.email, full_name: apt.user_name }, apt, apt.venue_name, cancel_reason);

    req.flash('success', 'Appointment cancelled.');
    res.redirect('/admin/appointments');
  } catch (err) { console.error(err); req.flash('error', 'Error cancelling.'); res.redirect('/admin/appointments'); }
};

// POST Bulk Approve / Reject
exports.postBulkAction = async (req, res) => {
  try {
    const { action, admin_remarks } = req.body;
    const rawIds = req.body.ids;
    if (!['approved', 'rejected'].includes(action)) {
      req.flash('error', 'Invalid bulk action.');
      return res.redirect('/admin/appointments');
    }
    const idList = (Array.isArray(rawIds) ? rawIds : [rawIds])
      .map(Number).filter(Boolean);
    if (!idList.length) {
      req.flash('error', 'No appointments selected.');
      return res.redirect('/admin/appointments');
    }

    const [appointments] = await db.query(
      `SELECT a.*, v.name as venue_name, u.email, u.full_name as user_name
       FROM appointments a JOIN venues v ON a.venue_id=v.id JOIN users u ON a.user_id=u.id
       WHERE a.id IN (${idList.map(() => '?').join(',')}) AND a.status = 'pending'`,
      idList);

    if (!appointments.length) {
      req.flash('error', 'No pending appointments found for selected IDs.');
      return res.redirect('/admin/appointments');
    }

    const remarks = admin_remarks || (action === 'approved' ? 'Bulk approved by admin.' : 'Bulk rejected by admin.');
    const isApproved = action === 'approved';
    const adminId = req.session.user.id;

    for (const apt of appointments) {
      // Update status
      await db.query('UPDATE appointments SET status = ?, admin_remarks = ? WHERE id = ?', [action, remarks, apt.id]);

      // Audit history
      await addHistory(apt.id, adminId, action, 'pending', action, remarks);
      await db.query('INSERT INTO activity_logs (user_id, action, description, appointment_id) VALUES (?, ?, ?, ?)',
        [adminId, action.toUpperCase(), `Admin bulk-${action} ${apt.reference_id}`, apt.id]);

      // In-app notification
      const title   = isApproved ? '✅ Appointment Approved!' : '❌ Appointment Rejected';
      const message = isApproved
        ? `Your request ${apt.reference_id} for "${apt.activity_name}" has been approved. You're all set!`
        : `Your request ${apt.reference_id} for "${apt.activity_name}" was rejected. Remarks: ${remarks}`;
      const type = isApproved ? 'success' : 'danger';

      const [notifResult] = await db.query(
        'INSERT INTO notifications (user_id, title, message, appointment_id, type) VALUES (?, ?, ?, ?, ?)',
        [apt.user_id, title, message, apt.id, type]);
      if (req.app.locals.pushNotification) {
        req.app.locals.pushNotification(apt.user_id, {
          id: notifResult.insertId, title, message, type,
          appointment_id: apt.id, is_read: 0, created_at: new Date().toISOString()
        });
      }

      // Email (non-blocking)
      const aptForEmail = { ...apt, admin_remarks: remarks };
      try {
        if (isApproved) await emailService.sendApprovalEmail({ email: apt.email, full_name: apt.user_name }, aptForEmail, apt.venue_name);
        else await emailService.sendRejectionEmail({ email: apt.email, full_name: apt.user_name }, aptForEmail, apt.venue_name);
      } catch (e) { /* email failure should not block the action */ }
    }

    req.flash('success', `${appointments.length} appointment(s) ${action} successfully.`);
    res.redirect('/admin/appointments');
  } catch (err) { console.error(err); req.flash('error', 'Error processing bulk action.'); res.redirect('/admin/appointments'); }
};


exports.getAnnouncements = async (req, res) => {
  try {
    const [announcements] = await db.query(
      `SELECT a.*, u.full_name as admin_name FROM announcements a JOIN users u ON a.admin_id=u.id ORDER BY a.created_at DESC LIMIT 50`);
    res.render('admin/announcements', {
      title: 'Announcements - MinSU VAS', user: req.session.user,
      announcements, messages: req.flash(), moment
    });
  } catch (err) { console.error(err); res.redirect('/admin/dashboard'); }
};

// POST Send Announcement
exports.postSendAnnouncement = async (req, res) => {
  try {
    const { title, message, target } = req.body;
    const adminId = req.session.user.id;

    const [result] = await db.query(
      'INSERT INTO announcements (admin_id, title, message, target) VALUES (?, ?, ?, ?)',
      [adminId, title, message, target]);

    // Get target users
    let userQuery = "SELECT * FROM users WHERE role = 'user' AND is_active = 1";
    if (target === 'students') userQuery += " AND requester_type = 'student'";
    else if (target === 'staff') userQuery += " AND requester_type = 'staff'";
    const [users] = await db.query(userQuery);

    // Create notifications for each user + SSE push
    for (const u of users) {
      const [nr] = await db.query(
        'INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)',
        [u.id, `📢 ${title}`, message, 'info']);
      if (req.app.locals.pushNotification) {
        req.app.locals.pushNotification(u.id, { id: nr.insertId, title: `📢 ${title}`, message, type: 'info', is_read: 0, created_at: new Date().toISOString() });
      }
    }

    await db.query('INSERT INTO activity_logs (user_id, action, description) VALUES (?, ?, ?)',
      [adminId, 'BROADCAST', `Sent announcement "${title}" to ${target} (${users.length} users)`]);

    // Send emails (non-blocking)
    await emailService.sendAnnouncementEmail(users, { title, message, target });

    req.flash('success', `Announcement sent to ${users.length} user(s) successfully!`);
    res.redirect('/admin/announcements');
  } catch (err) { console.error(err); req.flash('error', 'Error sending announcement.'); res.redirect('/admin/announcements'); }
};

// GET Venues Management
exports.getVenues = async (req, res) => {
  try {
    const [venues] = await db.query('SELECT * FROM venues ORDER BY name');
    res.render('admin/venues', {
      title: 'Venues - MinSU VAS',
      user: req.session.user,
      venues,
      messages: req.flash()
    });
  } catch (err) {
    console.error(err);
    res.redirect('/admin/dashboard');
  }
};

// POST Add Venue
exports.postAddVenue = async (req, res) => {
  try {
    const { name, description, capacity, location, venue_type, status } = req.body;
    const image = req.file ? req.file.filename : null;
    await db.query('INSERT INTO venues (name, description, capacity, location, venue_type, status, image) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [name, description, capacity, location, venue_type, status, image]);
    req.flash('success', 'Venue added successfully.');
    res.redirect('/admin/venues');
  } catch (err) {
    console.error(err);
    req.flash('error', 'Error adding venue.');
    res.redirect('/admin/venues');
  }
};

// POST Update Venue
exports.postUpdateVenue = async (req, res) => {
  try {
    const { id, name, description, capacity, location, venue_type, status } = req.body;
    const image = req.file ? req.file.filename : null;
    if (image) {
      await db.query('UPDATE venues SET name=?, description=?, capacity=?, location=?, venue_type=?, status=?, image=? WHERE id=?',
        [name, description, capacity, location, venue_type, status, image, id]);
    } else {
      await db.query('UPDATE venues SET name=?, description=?, capacity=?, location=?, venue_type=?, status=? WHERE id=?',
        [name, description, capacity, location, venue_type, status, id]);
    }
    req.flash('success', 'Venue updated successfully.');
    res.redirect('/admin/venues');
  } catch (err) {
    console.error(err);
    req.flash('error', 'Error updating venue.');
    res.redirect('/admin/venues');
  }
};

// POST Delete Venue
exports.postDeleteVenue = async (req, res) => {
  try {
    await db.query('DELETE FROM venues WHERE id = ?', [req.params.id]);
    req.flash('success', 'Venue deleted.');
    res.redirect('/admin/venues');
  } catch (err) {
    req.flash('error', 'Cannot delete venue with existing appointments.');
    res.redirect('/admin/venues');
  }
};

// GET Users Management
exports.getUsers = async (req, res) => {
  try {
    const [users] = await db.query('SELECT * FROM users ORDER BY created_at DESC');
    res.render('admin/users', {
      title: 'Users - MinSU VAS',
      user: req.session.user,
      users,
      messages: req.flash(),
      moment
    });
  } catch (err) {
    console.error(err);
    res.redirect('/admin/dashboard');
  }
};

// POST Update User
exports.postUpdateUser = async (req, res) => {
  try {
    const { id, full_name, email, role, is_active } = req.body;
    await db.query('UPDATE users SET full_name=?, email=?, role=?, is_active=? WHERE id=?',
      [full_name, email, role, is_active ? 1 : 0, id]);
    req.flash('success', 'User updated successfully.');
    res.redirect('/admin/users');
  } catch (err) {
    console.error(err);
    req.flash('error', 'Error updating user.');
    res.redirect('/admin/users');
  }
};

// POST Delete User
exports.postDeleteUser = async (req, res) => {
  try {
    await db.query('DELETE FROM users WHERE id = ? AND role != "admin"', [req.params.id]);
    req.flash('success', 'User deleted.');
    res.redirect('/admin/users');
  } catch (err) {
    req.flash('error', 'Error deleting user.');
    res.redirect('/admin/users');
  }
};

// GET Calendar
exports.getCalendar = async (req, res) => {
  try {
    const reqMonth = req.query.month || moment().format('YYYY-MM');

    const [appointments] = await db.query(`
      SELECT a.id, a.reference_id, a.activity_name, a.status,
             DATE_FORMAT(a.start_date, '%Y-%m-%d') as start_date,
             DATE_FORMAT(a.end_date,   '%Y-%m-%d') as end_date,
             TIME_FORMAT(a.start_time, '%H:%i')    as start_time,
             TIME_FORMAT(a.end_time,   '%H:%i')    as end_time,
             a.venue_id, v.name as venue_name, u.full_name
      FROM appointments a
      JOIN venues v ON a.venue_id = v.id
      JOIN users u ON a.user_id = u.id
      WHERE a.status IN ('approved', 'completed')
      ORDER BY a.start_date`);

    const [venues] = await db.query('SELECT * FROM venues');

    res.render('admin/calendar', {
      title: 'Calendar - MinSU VAS',
      user: req.session.user,
      appointments,
      venues,
      req_month: reqMonth,
      messages: req.flash(),
      moment
    });
  } catch (err) {
    console.error(err);
    res.redirect('/admin/dashboard');
  }
};

// GET Logs
exports.getLogs = async (req, res) => {
  try {
    const [logs] = await db.query(`
      SELECT al.*, u.full_name, a.reference_id
      FROM activity_logs al
      LEFT JOIN users u ON al.user_id = u.id
      LEFT JOIN appointments a ON al.appointment_id = a.id
      ORDER BY al.created_at DESC LIMIT 200`);
    
    res.render('admin/logs', {
      title: 'Activity Logs - MinSU VAS',
      user: req.session.user,
      logs,
      messages: req.flash(),
      moment
    });
  } catch (err) {
    console.error(err);
    res.redirect('/admin/dashboard');
  }
};

// GET Reports
exports.getReports = async (req, res) => {
  try {
    const [venueUsage] = await db.query(`
      SELECT v.name, COUNT(a.id) as count 
      FROM venues v LEFT JOIN appointments a ON v.id = a.venue_id AND a.status IN ('approved','completed')
      GROUP BY v.id ORDER BY count DESC`);

    const [categoryUsage] = await db.query(`
      SELECT appointment_type, COUNT(*) as count 
      FROM appointments WHERE status IN ('approved','completed')
      GROUP BY appointment_type ORDER BY count DESC`);

    const [monthlyStats] = await db.query(`
      SELECT DATE_FORMAT(created_at, '%Y-%m') as month, COUNT(*) as total,
             SUM(CASE WHEN status = 'approved'  THEN 1 ELSE 0 END) as approved,
             SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
             SUM(CASE WHEN status = 'rejected'  THEN 1 ELSE 0 END) as rejected,
             SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) as cancelled
      FROM appointments 
      GROUP BY month ORDER BY month DESC LIMIT 12`);

    const [userTypeStats] = await db.query(`
      SELECT u.requester_type, COUNT(a.id) as count
      FROM users u LEFT JOIN appointments a ON u.id = a.user_id
      WHERE u.role = 'user'
      GROUP BY u.requester_type`);

    res.render('admin/reports', {
      title: 'Reports - MinSU VAS',
      user: req.session.user,
      venueUsage, categoryUsage, monthlyStats, userTypeStats,
      messages: req.flash()
    });
  } catch (err) {
    console.error(err);
    res.redirect('/admin/dashboard');
  }
};

// GET Venue Availability Management
exports.getVenueAvailability = async (req, res) => {
  try {
    const venueId = req.params.id;
    const [venue] = await db.query('SELECT * FROM venues WHERE id = ?', [venueId]);
    if (!venue.length) {
      req.flash('error', 'Venue not found.');
      return res.redirect('/admin/venues');
    }

    // Get recurring weekly slots
    const [weeklySlots] = await db.query(
      'SELECT * FROM venue_availability WHERE venue_id = ? AND specific_date IS NULL ORDER BY day_of_week, start_time',
      [venueId]
    );

    // Get specific date overrides (next 90 days)
    const [dateOverrides] = await db.query(
      `SELECT *, DATE_FORMAT(specific_date, '%Y-%m-%d') as specific_date
       FROM venue_availability 
       WHERE venue_id = ? AND specific_date IS NOT NULL 
       AND specific_date >= CURDATE()
       ORDER BY specific_date, start_time`,
      [venueId]
    );

    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    // Group weekly slots by day
    const slotsByDay = {};
    days.forEach((d, i) => { slotsByDay[i] = []; });
    weeklySlots.forEach(s => { slotsByDay[s.day_of_week].push(s); });

    res.render('admin/venue-availability', {
      title: `Availability – ${venue[0].name}`,
      user: req.session.user,
      venue: venue[0],
      slotsByDay,
      dateOverrides,
      days,
      messages: req.flash(),
      moment
    });
  } catch (err) {
    console.error(err);
    req.flash('error', 'Error loading availability.');
    res.redirect('/admin/venues');
  }
};

// POST Add Availability Slot
exports.postAddAvailabilitySlot = async (req, res) => {
  try {
    const { venue_id, day_of_week, specific_date, slot_label, start_time, end_time, is_blocked, notes } = req.body;
    await db.query(
      `INSERT INTO venue_availability (venue_id, day_of_week, specific_date, slot_label, start_time, end_time, is_blocked, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        venue_id,
        specific_date ? null : (day_of_week !== '' ? day_of_week : null),
        specific_date || null,
        slot_label,
        start_time,
        end_time,
        is_blocked ? 1 : 0,
        notes || null
      ]
    );
    req.flash('success', 'Availability slot added.');
    res.redirect(`/admin/venues/${venue_id}/availability`);
  } catch (err) {
    console.error(err);
    req.flash('error', 'Error adding slot.');
    res.redirect('/admin/venues');
  }
};

// POST Update Availability Slot
exports.postUpdateAvailabilitySlot = async (req, res) => {
  try {
    const { id, venue_id, slot_label, start_time, end_time, is_blocked, notes } = req.body;
    await db.query(
      `UPDATE venue_availability SET slot_label=?, start_time=?, end_time=?, is_blocked=?, notes=? WHERE id=?`,
      [slot_label, start_time, end_time, is_blocked ? 1 : 0, notes || null, id]
    );
    req.flash('success', 'Slot updated.');
    res.redirect(`/admin/venues/${venue_id}/availability`);
  } catch (err) {
    console.error(err);
    req.flash('error', 'Error updating slot.');
    res.redirect('/admin/venues');
  }
};

// POST Delete Availability Slot
exports.postDeleteAvailabilitySlot = async (req, res) => {
  try {
    const { venue_id } = req.body;
    await db.query('DELETE FROM venue_availability WHERE id = ?', [req.params.slotId]);
    req.flash('success', 'Slot deleted.');
    res.redirect(`/admin/venues/${venue_id}/availability`);
  } catch (err) {
    console.error(err);
    req.flash('error', 'Error deleting slot.');
    res.redirect('/admin/venues');
  }
};

// API: Get availability slots for a venue (used by booking form)
exports.getVenueSlots = async (req, res) => {
  try {
    const { venue_id, date } = req.query;
    if (!venue_id || !date) return res.json([]);

    const dayOfWeek = moment(date, 'YYYY-MM-DD').day();

    // Get weekly recurring slots for that day
    const [weeklySlots] = await db.query(
      `SELECT * FROM venue_availability 
       WHERE venue_id = ? AND day_of_week = ? AND specific_date IS NULL AND is_blocked = 0
       ORDER BY start_time`,
      [venue_id, dayOfWeek]
    );

    // Get date-specific overrides
    const [dateSlots] = await db.query(
      `SELECT * FROM venue_availability 
       WHERE venue_id = ? AND specific_date = ?
       ORDER BY start_time`,
      [venue_id, date]
    );

    // Date-specific blocked slots
    const blockedSlots = dateSlots.filter(s => s.is_blocked);
    // Date-specific available extras
    const extraSlots = dateSlots.filter(s => !s.is_blocked);

    // Get already-booked appointments for this venue/date
    const [booked] = await db.query(
      `SELECT start_time, end_time FROM appointments 
       WHERE venue_id = ? AND status NOT IN ('rejected', 'cancelled')
       AND start_date <= ? AND end_date >= ?`,
      [venue_id, date, date]
    );

    // Merge weekly + extras, remove blocked, mark booked
    const allSlots = [...weeklySlots, ...extraSlots].map(slot => {
      const isBlockedByDate = blockedSlots.some(b =>
        b.start_time <= slot.start_time && b.end_time >= slot.end_time
      );
      const isBooked = booked.some(b =>
        slot.start_time < b.end_time && slot.end_time > b.start_time
      );
      return {
        ...slot,
        is_available: !isBlockedByDate && !isBooked,
        is_booked: isBooked
      };
    }).filter(s => !blockedSlots.some(b =>
      b.start_time <= s.start_time && b.end_time >= s.end_time && !s.specific_date
    ));

    res.json(allSlots);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// API: Get calendar data for venue availability page
exports.getCalendarData = async (req, res) => {
  try {
    const [appointments] = await db.query(`
      SELECT a.id, a.reference_id, a.activity_name, a.start_date, a.end_date,
             a.start_time, a.end_time, a.status, v.name as venue_name
      FROM appointments a JOIN venues v ON a.venue_id = v.id
      WHERE a.status = 'approved'`);
    res.json(appointments);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

