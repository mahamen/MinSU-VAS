# MinSU VAS — Mindoro State University Venue Appointment System

A full-stack web application for managing university venue bookings with a professional green theme.

---

## Tech Stack
- **Backend:** Node.js + Express.js
- **Database:** MySQL
- **Template Engine:** EJS
- **Styling:** Custom CSS (green/dark-green professional theme)
- **Authentication:** bcryptjs + express-session

---

## Quick Setup

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment
Copy `.env.example` to `.env` and fill in your values:
```bash
cp .env.example .env
```

Edit `.env`:
```
PORT=3000
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=yourpassword
DB_NAME=minsu_vas
SESSION_SECRET=minsu_vas_secret_key_2024
```

### 3. Set Up Database
Run the SQL schema in your MySQL client:
```bash
mysql -u root -p < database.sql
```

Or paste the contents of `database.sql` into MySQL Workbench / phpMyAdmin.

### 4. Start the Server
```bash
# Development (with auto-reload)
npm run dev

# Production
npm start
```

### 5. Open in Browser
```
http://localhost:3000
```

---

## Default Credentials

| Role  | Email                  | Password   |
|-------|------------------------|------------|
| Admin | admin@minsu.edu.ph     | password   |

> Register a new user account via the Register tab on the login page.

---

## Features

### User (Requester)
- Register / Login
- Browse available venues with calendar
- Submit venue appointment requests
- Upload supporting documents
- Track request status (Pending / Approved / Rejected)
- Receive in-app notifications
- View request history and details
- Manage profile

### Admin
- Dashboard with live stats
- Review and approve/reject requests with remarks
- Full appointment management with filters
- Venue management (Add / Edit / Delete / Set Status)
- User management (Edit roles, activate/deactivate)
- Interactive calendar view of all approved appointments
- Activity logs with timestamps
- Reports: venue usage, category breakdown, monthly trends

---

## Project Structure
```
minsu-vas/
├── app.js                  # Main server entry point
├── database.sql            # Database schema & seed data
├── .env.example            # Environment config template
├── package.json
├── config/
│   └── db.js               # MySQL connection pool
├── controllers/
│   ├── authController.js
│   ├── userController.js
│   └── adminController.js
├── middleware/
│   └── auth.js             # Auth guards
├── routes/
│   ├── auth.js
│   ├── user.js
│   └── admin.js
├── public/
│   ├── css/
│   │   └── style.css       # Main stylesheet
│   └── uploads/            # Uploaded documents (auto-created)
└── views/
    ├── home.ejs            # Landing page
    ├── 404.ejs
    ├── auth/
    │   └── login.ejs       # Login + Register
    ├── user/
    │   ├── dashboard.ejs
    │   ├── new-request.ejs
    │   ├── confirmation.ejs
    │   ├── my-requests.ejs
    │   ├── request-detail.ejs
    │   ├── venues.ejs
    │   └── profile.ejs
    ├── admin/
    │   ├── dashboard.ejs
    │   ├── appointments.ejs
    │   ├── appointment-detail.ejs
    │   ├── venues.ejs
    │   ├── users.ejs
    │   ├── calendar.ejs
    │   ├── logs.ejs
    │   └── reports.ejs
    └── partials/
        ├── header.ejs
        ├── footer.ejs
        ├── user-nav.ejs
        ├── admin-nav.ejs
        └── admin-sidebar.ejs
```

---

## Notes
- Uploaded files are stored in `public/uploads/`
- Session expires after 24 hours
- The default admin password is `password` — **change it in production!**
- For email notifications, configure SMTP in `.env`
