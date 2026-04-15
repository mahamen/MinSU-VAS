const nodemailer = require('nodemailer');

// Email is only active when credentials are configured in .env
const isConfigured = !!(process.env.EMAIL_USER && process.env.EMAIL_PASS);

const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.EMAIL_PORT) || 587,
  secure: false,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  },
  // Prevent hanging connections on local/offline environments
  connectionTimeout: 5000,  // 5s to connect
  greetingTimeout: 5000,    // 5s for server greeting
  socketTimeout: 10000,     // 10s per socket operation
  // Don't throw on missing credentials
  ignoreTLS: false
});

const FROM = `"MinSU VAS" <${process.env.EMAIL_USER || 'noreply@minsu.edu.ph'}>`;

// ─── Safe send wrapper — never throws, logs cleanly ─────────────────────────
async function safeSend(mailOptions) {
  if (!isConfigured) return; // skip silently if no credentials
  try {
    await transporter.sendMail(mailOptions);
  } catch (err) {
    const reason = err.code === 'ENOTFOUND'   ? 'DNS/network unreachable (offline?)' :
                   err.code === 'ECONNREFUSED' ? 'SMTP connection refused' :
                   err.code === 'EAUTH'        ? 'Authentication failed — check EMAIL_USER/PASS' :
                   err.message;
    console.warn(`[Email skipped] ${mailOptions.subject || ''} → ${reason}`);
  }
}

// ─── Base HTML template ───────────────────────────────────────────────────────
function baseTemplate(title, content) {
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  body{margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;}
  .wrap{max-width:580px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 16px rgba(0,0,0,.08);}
  .header{background:linear-gradient(135deg,#16a34a,#14532d);padding:32px 36px;color:#fff;}
  .header h1{margin:0;font-size:22px;font-weight:800;letter-spacing:-.3px;}
  .header p{margin:6px 0 0;opacity:.8;font-size:13px;}
  .body{padding:32px 36px;}
  .body h2{margin:0 0 12px;font-size:18px;color:#111827;}
  .body p{margin:0 0 16px;font-size:14px;color:#374151;line-height:1.6;}
  .detail-box{background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:18px 20px;margin:20px 0;}
  .detail-box table{width:100%;border-collapse:collapse;}
  .detail-box td{padding:6px 0;font-size:13px;vertical-align:top;}
  .detail-box td:first-child{color:#6b7280;width:140px;font-weight:600;}
  .detail-box td:last-child{color:#111827;font-weight:600;}
  .btn{display:inline-block;padding:12px 28px;background:#16a34a;color:#fff !important;text-decoration:none;border-radius:8px;font-weight:700;font-size:14px;margin:8px 0;}
  .badge{display:inline-block;padding:3px 10px;border-radius:20px;font-size:12px;font-weight:700;}
  .badge-approved{background:#dcfce7;color:#166534;}
  .badge-rejected{background:#fee2e2;color:#991b1b;}
  .badge-pending{background:#fef3c7;color:#92400e;}
  .badge-cancelled{background:#f3f4f6;color:#374151;}
  .footer{background:#f9fafb;border-top:1px solid #e5e7eb;padding:20px 36px;text-align:center;font-size:12px;color:#9ca3af;}
  .divider{border:none;border-top:1px solid #e5e7eb;margin:20px 0;}
  .alert{border-radius:8px;padding:14px 16px;margin:16px 0;font-size:13px;}
  .alert-success{background:#dcfce7;border-left:4px solid #16a34a;color:#166534;}
  .alert-danger{background:#fee2e2;border-left:4px solid #ef4444;color:#991b1b;}
  .alert-info{background:#eff6ff;border-left:4px solid #3b82f6;color:#1e40af;}
  .alert-warning{background:#fffbeb;border-left:4px solid #f59e0b;color:#92400e;}
  .timeline{margin:16px 0;}
  .timeline-item{display:flex;gap:12px;padding:8px 0;border-left:2px solid #e5e7eb;padding-left:14px;position:relative;margin-left:6px;}
  .timeline-item::before{content:'';position:absolute;left:-5px;top:12px;width:8px;height:8px;border-radius:50%;background:#16a34a;}
</style></head><body>
<div class="wrap">
  <div class="header">
    <h1>🏛️ MinSU VAS</h1>
    <p>Mindoro State University Venue Appointment System</p>
  </div>
  <div class="body">${content}</div>
  <div class="footer">
    <p>© ${new Date().getFullYear()} Mindoro State University · Venue Appointment System</p>
    <p>This is an automated message. Please do not reply to this email.</p>
  </div>
</div></body></html>`;
}

// ─── Email senders ────────────────────────────────────────────────────────────

async function sendVerificationEmail(user, token, baseUrl) {
  const link = `${baseUrl}/auth/verify-email?token=${token}`;
  const html = baseTemplate('Verify Your Email', `
    <h2>Welcome to MinSU VAS, ${user.full_name}!</h2>
    <p>Thank you for registering. Please verify your email address to activate your account and start submitting venue requests.</p>
    <p style="text-align:center;margin:28px 0;">
      <a href="${link}" class="btn">✉️ Verify Email Address</a>
    </p>
    <div class="alert alert-info">
      <strong>Link expires in 24 hours.</strong> If you did not create this account, you can safely ignore this email.
    </div>
    <hr class="divider">
    <p style="font-size:12px;color:#6b7280;">Or copy this link: <a href="${link}">${link}</a></p>
  `);
  await safeSend({ from: FROM, to: user.email, subject: 'Verify your MinSU VAS email address', html });
}

async function sendApprovalEmail(user, appointment, venueName) {
  const html = baseTemplate('Appointment Approved', `
    <div class="alert alert-success">✅ Your venue request has been <strong>approved!</strong></div>
    <h2>Great news, ${user.full_name}!</h2>
    <p>Your appointment request has been reviewed and approved by the MinSU administration. Please see the details below:</p>
    <div class="detail-box">
      <table>
        <tr><td>Reference ID</td><td>${appointment.reference_id}</td></tr>
        <tr><td>Activity</td><td>${appointment.activity_name}</td></tr>
        <tr><td>Venue</td><td>${venueName}</td></tr>
        <tr><td>Date</td><td>${appointment.start_date} – ${appointment.end_date}</td></tr>
        <tr><td>Time</td><td>${appointment.start_time} – ${appointment.end_time}</td></tr>
        <tr><td>Status</td><td><span class="badge badge-approved">APPROVED</span></td></tr>
        ${appointment.admin_remarks ? `<tr><td>Admin Remarks</td><td>${appointment.admin_remarks}</td></tr>` : ''}
      </table>
    </div>
    <p>Please ensure you follow the MinSU venue usage guidelines during your event. If you have any questions, contact the administration office.</p>
    <p style="text-align:center;margin-top:24px;">
      <a href="${process.env.APP_URL || 'http://localhost:3000'}/user/my-requests" class="btn">View My Requests</a>
    </p>
  `);
  await safeSend({ from: FROM, to: user.email, subject: `✅ Appointment Approved – ${appointment.reference_id}`, html });
}

async function sendRejectionEmail(user, appointment, venueName) {
  const html = baseTemplate('Appointment Update', `
    <div class="alert alert-danger">❌ Your venue request was <strong>not approved.</strong></div>
    <h2>Hello, ${user.full_name}</h2>
    <p>Unfortunately, your appointment request has been reviewed and was not approved at this time. Please review the details below:</p>
    <div class="detail-box">
      <table>
        <tr><td>Reference ID</td><td>${appointment.reference_id}</td></tr>
        <tr><td>Activity</td><td>${appointment.activity_name}</td></tr>
        <tr><td>Venue</td><td>${venueName}</td></tr>
        <tr><td>Date</td><td>${appointment.start_date} – ${appointment.end_date}</td></tr>
        <tr><td>Status</td><td><span class="badge badge-rejected">REJECTED</span></td></tr>
        ${appointment.admin_remarks ? `<tr><td>Reason</td><td style="color:#991b1b;">${appointment.admin_remarks}</td></tr>` : ''}
      </table>
    </div>
    <p>You are welcome to submit a new request for a different date or venue. If you believe this decision was made in error, please contact the administration office directly.</p>
    <p style="text-align:center;margin-top:24px;">
      <a href="${process.env.APP_URL || 'http://localhost:3000'}/user/new-request" class="btn">Submit New Request</a>
    </p>
  `);
  await safeSend({ from: FROM, to: user.email, subject: `❌ Appointment Update – ${appointment.reference_id}`, html });
}

async function sendSubmissionConfirmation(user, appointment, venueName) {
  const html = baseTemplate('Request Submitted', `
    <div class="alert alert-info">📋 Your request has been <strong>submitted</strong> and is awaiting review.</div>
    <h2>Thank you, ${user.full_name}!</h2>
    <p>Your venue appointment request has been received. The MinSU administration will review it shortly. You will receive an email once a decision has been made.</p>
    <div class="detail-box">
      <table>
        <tr><td>Reference ID</td><td><strong>${appointment.reference_id}</strong></td></tr>
        <tr><td>Activity</td><td>${appointment.activity_name}</td></tr>
        <tr><td>Venue</td><td>${venueName}</td></tr>
        <tr><td>Date</td><td>${appointment.start_date} – ${appointment.end_date}</td></tr>
        <tr><td>Time</td><td>${appointment.start_time} – ${appointment.end_time}</td></tr>
        <tr><td>Status</td><td><span class="badge badge-pending">PENDING</span></td></tr>
      </table>
    </div>
    <p>Keep your reference ID <strong>${appointment.reference_id}</strong> for tracking. You can check the status of your request anytime by logging into MinSU VAS.</p>
    <p style="text-align:center;margin-top:24px;">
      <a href="${process.env.APP_URL || 'http://localhost:3000'}/user/my-requests" class="btn">Track My Request</a>
    </p>
  `);
  await safeSend({ from: FROM, to: user.email, subject: `📋 Request Submitted – ${appointment.reference_id}`, html });
}

async function sendCancellationEmail(user, appointment, venueName, reason) {
  const html = baseTemplate('Request Cancelled', `
    <div class="alert alert-warning">🚫 Your venue request has been <strong>cancelled.</strong></div>
    <h2>Hello, ${user.full_name}</h2>
    <p>Your appointment request has been cancelled. Here are the details:</p>
    <div class="detail-box">
      <table>
        <tr><td>Reference ID</td><td>${appointment.reference_id}</td></tr>
        <tr><td>Activity</td><td>${appointment.activity_name}</td></tr>
        <tr><td>Venue</td><td>${venueName}</td></tr>
        <tr><td>Date</td><td>${appointment.start_date} – ${appointment.end_date}</td></tr>
        <tr><td>Status</td><td><span class="badge badge-cancelled">CANCELLED</span></td></tr>
        ${reason ? `<tr><td>Reason</td><td>${reason}</td></tr>` : ''}
      </table>
    </div>
    <p>If you still need a venue, you can submit a new request at any time.</p>
    <p style="text-align:center;margin-top:24px;">
      <a href="${process.env.APP_URL || 'http://localhost:3000'}/user/new-request" class="btn">Submit New Request</a>
    </p>
  `);
  await safeSend({ from: FROM, to: user.email, subject: `🚫 Request Cancelled – ${appointment.reference_id}`, html });
}

async function sendAnnouncementEmail(users, announcement) {
  for (const user of users) {
    const html = baseTemplate('Announcement from MinSU VAS', `
      <div class="alert alert-info">📢 <strong>Announcement from Administration</strong></div>
      <h2>${announcement.title}</h2>
      <p style="white-space:pre-line;">${announcement.message}</p>
      <hr class="divider">
      <p style="font-size:12px;color:#6b7280;">This announcement was sent to all ${announcement.target === 'all' ? 'MinSU VAS users' : announcement.target}.</p>
    `);
    try {
      await safeSend({ from: FROM, to: user.email, subject: `📢 ${announcement.title} – MinSU VAS`, html });
    } catch (e) { /* safeSend never throws — this is a no-op safety net */ }
  }
}

async function sendAdminNewRequestEmail(admins, appointment, userName, venueName) {
  for (const admin of admins) {
    const html = baseTemplate('New Appointment Request', `
      <div class="alert alert-info">📋 A new venue appointment request has been submitted.</div>
      <h2>New Request: ${appointment.reference_id}</h2>
      <div class="detail-box">
        <table>
          <tr><td>Requested by</td><td>${userName}</td></tr>
          <tr><td>Activity</td><td>${appointment.activity_name}</td></tr>
          <tr><td>Type</td><td>${appointment.appointment_type}</td></tr>
          <tr><td>Venue</td><td>${venueName}</td></tr>
          <tr><td>Date</td><td>${appointment.start_date} – ${appointment.end_date}</td></tr>
          <tr><td>Time</td><td>${appointment.start_time} – ${appointment.end_time}</td></tr>
          <tr><td>Attendees</td><td>${appointment.expected_attendees}</td></tr>
        </table>
      </div>
      <p style="text-align:center;margin-top:24px;">
        <a href="${process.env.APP_URL || 'http://localhost:3000'}/admin/appointments" class="btn">Review Request</a>
      </p>
    `);
    try {
      await safeSend({ from: FROM, to: admin.email, subject: `📋 New Request: ${appointment.reference_id} – ${userName}`, html });
    } catch (e) { /* safeSend never throws */ }
  }
}

async function sendCompletionEmail(user, appointment, venueName, hasDamage) {
  const html = baseTemplate('Booking Completed', `
    <div class="alert alert-success">✅ Your booking has been marked as <strong>Completed!</strong></div>
    <h2>Thank you, ${user.full_name}!</h2>
    <p>Your venue booking has been officially completed. Both the before and after event condition reports have been submitted by the administration.</p>
    <div class="detail-box">
      <table>
        <tr><td>Reference ID</td><td>${appointment.reference_id}</td></tr>
        <tr><td>Activity</td><td>${appointment.activity_name}</td></tr>
        <tr><td>Venue</td><td>${venueName}</td></tr>
        <tr><td>Date</td><td>${appointment.start_date}</td></tr>
        <tr><td>Time</td><td>${appointment.start_time} – ${appointment.end_time}</td></tr>
        <tr><td>Status</td><td><span class="badge badge-approved">COMPLETED</span></td></tr>
        ${hasDamage ? `<tr><td>Note</td><td style="color:#991b1b;">⚠️ Damage or issues were noted in the after-event report. Please coordinate with the administration office if needed.</td></tr>` : ''}
      </table>
    </div>
    <p>We hope your event was a success! Feel free to submit another venue request anytime.</p>
    <p style="text-align:center;margin-top:24px;">
      <a href="${process.env.APP_URL || 'http://localhost:3000'}/user/my-requests" class="btn">View My Requests</a>
    </p>
  `);
  await safeSend({ from: FROM, to: user.email, subject: `✅ Booking Completed – ${appointment.reference_id}`, html });
}

module.exports = {
  sendVerificationEmail,
  sendApprovalEmail,
  sendRejectionEmail,
  sendSubmissionConfirmation,
  sendCancellationEmail,
  sendAnnouncementEmail,
  sendAdminNewRequestEmail,
  sendCompletionEmail
};
