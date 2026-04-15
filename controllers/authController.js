const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../config/db');
const emailService = require('../services/emailService');

// GET Login Page
exports.getLogin = (req, res) => {
  res.render('auth/login', { title: 'Login - MinSU VAS', messages: req.flash() });
};

// POST Login
exports.postLogin = async (req, res) => {
  const { email, password } = req.body;
  try {
    const [users] = await db.query('SELECT * FROM users WHERE email = ? AND is_active = 1', [email]);
    if (!users.length) {
      req.flash('error', 'Invalid email or password.');
      return res.redirect('/auth/login');
    }
    const user = users[0];
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      req.flash('error', 'Invalid email or password.');
      return res.redirect('/auth/login');
    }
    // Check email verification (skip for admins)
    if (user.role !== 'admin' && !user.email_verified) {
      req.flash('error', 'Please verify your email address before logging in. Check your inbox for the verification link.');
      return res.redirect('/auth/login');
    }
    req.session.user = { id: user.id, full_name: user.full_name, email: user.email, role: user.role, profile_pic: user.profile_pic };
    await db.query('INSERT INTO activity_logs (user_id, action, description, ip_address) VALUES (?, ?, ?, ?)',
      [user.id, 'LOGIN', `User ${user.full_name} logged in`, req.ip]);
    return res.redirect(user.role === 'admin' ? '/admin/dashboard' : '/user/dashboard');
  } catch (err) {
    console.error(err);
    req.flash('error', 'Server error. Please try again.');
    res.redirect('/auth/login');
  }
};

// GET Register Page
exports.getRegister = (req, res) => {
  res.render('auth/login', { title: 'Register - MinSU VAS', messages: req.flash(), tab: 'register' });
};

// POST Register
exports.postRegister = async (req, res) => {
  const { full_name, email, password, confirm_password, requester_type, student_type, staff_type, department, contact_number } = req.body;
  try {
    if (password !== confirm_password) {
      req.flash('error', 'Passwords do not match.');
      return res.redirect('/auth/register');
    }
    if (password.length < 8) {
      req.flash('error', 'Password must be at least 8 characters.');
      return res.redirect('/auth/register');
    }
    const [existing] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
    if (existing.length) {
      req.flash('error', 'Email already registered.');
      return res.redirect('/auth/register');
    }
    const hashed = await bcrypt.hash(password, 10);
    const [result] = await db.query(
      'INSERT INTO users (full_name, email, password, role, requester_type, student_type, staff_type, department, contact_number) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [full_name, email, hashed, 'user', requester_type,
       requester_type === 'student' ? student_type : null,
       requester_type === 'staff' ? staff_type : null,
       department, contact_number]
    );

    // Create verification token
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await db.query('INSERT INTO email_verifications (user_id, token, expires_at) VALUES (?, ?, ?)',
      [result.insertId, token, expires]);

    // Send verification email (non-blocking)
    try {
      const baseUrl = `${req.protocol}://${req.get('host')}`;
      await emailService.sendVerificationEmail({ full_name, email }, token, baseUrl);
      req.flash('success', 'Registration successful! Please check your email to verify your account before logging in.');
    } catch (emailErr) {
      console.error('Verification email failed:', emailErr.message);
      req.flash('success', 'Registration successful! Email verification is currently unavailable — please contact admin to activate your account.');
    }
    res.redirect('/auth/login');
  } catch (err) {
    console.error(err);
    req.flash('error', 'Server error. Please try again.');
    res.redirect('/auth/register');
  }
};

// GET Verify Email
exports.getVerifyEmail = async (req, res) => {
  const { token } = req.query;
  try {
    const [rows] = await db.query(
      'SELECT * FROM email_verifications WHERE token = ? AND used = 0 AND expires_at > NOW()',
      [token]
    );
    if (!rows.length) {
      req.flash('error', 'Verification link is invalid or has expired. Please register again or contact admin.');
      return res.redirect('/auth/login');
    }
    const v = rows[0];
    await db.query('UPDATE users SET email_verified = 1, email_verified_at = NOW() WHERE id = ?', [v.user_id]);
    await db.query('UPDATE email_verifications SET used = 1 WHERE id = ?', [v.id]);
    req.flash('success', 'Email verified successfully! You can now log in.');
    res.redirect('/auth/login');
  } catch (err) {
    console.error(err);
    req.flash('error', 'Server error during verification.');
    res.redirect('/auth/login');
  }
};

// POST Resend Verification
exports.postResendVerification = async (req, res) => {
  const { email } = req.body;
  try {
    const [users] = await db.query('SELECT * FROM users WHERE email = ? AND email_verified = 0', [email]);
    if (!users.length) {
      req.flash('error', 'No unverified account found with that email.');
      return res.redirect('/auth/login');
    }
    const user = users[0];
    // Invalidate old tokens
    await db.query('UPDATE email_verifications SET used = 1 WHERE user_id = ?', [user.id]);
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await db.query('INSERT INTO email_verifications (user_id, token, expires_at) VALUES (?, ?, ?)',
      [user.id, token, expires]);
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    await emailService.sendVerificationEmail(user, token, baseUrl);
    req.flash('success', 'Verification email resent! Please check your inbox.');
    res.redirect('/auth/login');
  } catch (err) {
    console.error(err);
    req.flash('error', 'Error resending verification email.');
    res.redirect('/auth/login');
  }
};

// GET Logout
exports.logout = async (req, res) => {
  if (req.session.user) {
    await db.query('INSERT INTO activity_logs (user_id, action, description) VALUES (?, ?, ?)',
      [req.session.user.id, 'LOGOUT', `User ${req.session.user.full_name} logged out`]);
  }
  req.session.destroy();
  res.redirect('/');
};
