require('dotenv').config();
const express = require('express');
const session = require('express-session');
const flash = require('connect-flash');
const methodOverride = require('method-override');
const path = require('path');
const fs = require('fs');
const db = require('./config/db');

const app = express();

// Create uploads directory
const uploadsDir = path.join(__dirname, 'public/uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
const conditionsDir = path.join(__dirname, 'public/uploads/conditions');
if (!fs.existsSync(conditionsDir)) fs.mkdirSync(conditionsDir, { recursive: true });

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride('_method'));
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  secret: process.env.SESSION_SECRET || 'minsu_secret',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

app.use(flash());

// ─── SSE client store ─────────────────────────────────────────────────────────
const sseClients = new Map();

function pushNotification(userId, payload) {
  const key = String(userId);
  const clients = sseClients.get(key);
  if (clients && clients.size > 0) {
    const data = 'data: ' + JSON.stringify(payload) + '\n\n';
    clients.forEach(res => { try { res.write(data); } catch (e) { clients.delete(res); } });
  }
}
app.locals.pushNotification = pushNotification;
// ──────────────────────────────────────────────────────────────────────────────

// Global middleware
app.use(async (req, res, next) => {
  res.locals.currentUser = req.session.user || null;
  res.locals.success_msg  = req.flash('success');
  res.locals.error_msg    = req.flash('error');
  res.locals.unreadCount  = 0;
  if (req.session.user) {
    try {
      const [rows] = await db.query(
        'SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0',
        [req.session.user.id]
      );
      res.locals.unreadCount = rows[0].cnt || 0;
    } catch (_) {}
  }
  next();
});

// SSE endpoint
app.get('/notifications/stream', (req, res) => {
  if (!req.session.user) return res.status(401).end();
  res.setHeader('Content-Type',  'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection',    'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  res.write(': heartbeat\n\n');

  const userId = String(req.session.user.id);
  if (!sseClients.has(userId)) sseClients.set(userId, new Set());
  sseClients.get(userId).add(res);

  const hb = setInterval(() => { try { res.write(': heartbeat\n\n'); } catch (_) {} }, 25000);
  req.on('close', () => {
    clearInterval(hb);
    const clients = sseClients.get(userId);
    if (clients) { clients.delete(res); if (clients.size === 0) sseClients.delete(userId); }
  });
});

app.use('/auth',  require('./routes/auth'));
app.use('/user',  require('./routes/user'));
app.use('/admin', require('./routes/admin'));
app.use('/notifications', require('./routes/notifications'));

app.get('/', (req, res) => {
  if (req.session.user) {
    return res.redirect(req.session.user.role === 'admin' ? '/admin/dashboard' : '/user/dashboard');
  }
  res.render('home', { title: 'MinSU VAS - Mindoro State University Venue Appointment System' });
});

app.use((req, res) => {
  res.status(404).render('404', { title: '404 - MinSU VAS', user: req.session.user || null });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('MinSU VAS running on http://localhost:' + PORT);
  console.log('Default Admin: admin@minsu.edu.ph / password');
});
