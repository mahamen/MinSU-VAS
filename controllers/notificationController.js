const db = require('../config/db');
const moment = require('moment');

// ─── Helper: create a notification and push it via SSE ────────────────────────
async function createNotification(app, userId, title, message, appointmentId = null, type = 'info') {
  const [result] = await db.query(
    'INSERT INTO notifications (user_id, title, message, appointment_id, type) VALUES (?, ?, ?, ?, ?)',
    [userId, title, message, appointmentId, type]
  );
  const notifId = result.insertId;

  // Real-time push via SSE
  if (app && app.locals.pushNotification) {
    app.locals.pushNotification(userId, {
      id: notifId,
      title,
      message,
      appointment_id: appointmentId,
      type,
      is_read: 0,
      created_at: new Date().toISOString()
    });
  }
  return notifId;
}

module.exports.createNotification = createNotification;

// ─── GET: Full notifications page (user or admin) ─────────────────────────────
exports.getNotificationsPage = async (req, res) => {
  try {
    const userId = req.session.user.id;
    const { filter } = req.query; // 'unread' | 'read' | '' (all)

    let query = 'SELECT n.*, a.reference_id, a.activity_name FROM notifications n LEFT JOIN appointments a ON n.appointment_id = a.id WHERE n.user_id = ?';
    const params = [userId];
    if (filter === 'unread') { query += ' AND n.is_read = 0'; }
    else if (filter === 'read') { query += ' AND n.is_read = 1'; }
    query += ' ORDER BY n.created_at DESC LIMIT 100';

    const [notifications] = await db.query(query, params);

    const [counts] = await db.query(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END) AS unread,
              SUM(CASE WHEN is_read = 1 THEN 1 ELSE 0 END) AS read_count
       FROM notifications WHERE user_id = ?`,
      [userId]
    );

    const isAdmin = req.session.user.role === 'admin';
    res.render(isAdmin ? 'admin/notifications' : 'user/notifications', {
      title: 'Notifications - MinSU VAS',
      user: req.session.user,
      notifications,
      counts: counts[0],
      filter: filter || 'all',
      messages: req.flash(),
      moment
    });
  } catch (err) {
    console.error(err);
    req.flash('error', 'Error loading notifications.');
    res.redirect('/');
  }
};

// ─── POST: Mark single notification as read ────────────────────────────────────
exports.markOneRead = async (req, res) => {
  try {
    await db.query(
      'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?',
      [req.params.id, req.session.user.id]
    );
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false });
  }
};

// ─── POST: Mark all notifications as read ─────────────────────────────────────
exports.markAllRead = async (req, res) => {
  try {
    await db.query(
      'UPDATE notifications SET is_read = 1 WHERE user_id = ?',
      [req.session.user.id]
    );
    res.json({ success: true, count: 0 });
  } catch (err) {
    res.json({ success: false });
  }
};

// ─── POST: Delete single notification ─────────────────────────────────────────
exports.deleteOne = async (req, res) => {
  try {
    await db.query(
      'DELETE FROM notifications WHERE id = ? AND user_id = ?',
      [req.params.id, req.session.user.id]
    );
    res.json({ success: true });
  } catch (err) {
    res.json({ success: false });
  }
};

// ─── POST: Delete all read notifications ──────────────────────────────────────
exports.deleteAllRead = async (req, res) => {
  try {
    await db.query(
      'DELETE FROM notifications WHERE user_id = ? AND is_read = 1',
      [req.session.user.id]
    );
    req.flash('success', 'Cleared all read notifications.');
    res.redirect('back');
  } catch (err) {
    req.flash('error', 'Error clearing notifications.');
    res.redirect('back');
  }
};

// ─── GET: API – fetch latest N notifications (for dropdown) ───────────────────
exports.getDropdown = async (req, res) => {
  try {
    const [notifications] = await db.query(
      `SELECT n.*, a.reference_id FROM notifications n
       LEFT JOIN appointments a ON n.appointment_id = a.id
       WHERE n.user_id = ?
       ORDER BY n.created_at DESC LIMIT 10`,
      [req.session.user.id]
    );
    const [unread] = await db.query(
      'SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0',
      [req.session.user.id]
    );
    res.json({ notifications, unreadCount: unread[0].cnt });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
