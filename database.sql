-- MinSU VAS Database Schema
-- Run this file to set up the database

CREATE DATABASE IF NOT EXISTS minsu_vas;
USE minsu_vas;

-- Users Table
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password VARCHAR(255) NOT NULL,
  role ENUM('user', 'admin') DEFAULT 'user',
  requester_type ENUM('student', 'staff') DEFAULT NULL,
  student_type ENUM('undergraduate', 'graduate') DEFAULT NULL,
  staff_type ENUM('faculty', 'admin', 'other') DEFAULT NULL,
  department ENUM(
    'Graduate School',
    'College of Arts and Sciences',
    'College of Teacher Education',
    'College of Computer Studies',
    'College of Criminal Justice Education',
    'College of Business and Management'
  ) DEFAULT NULL,
  contact_number VARCHAR(20) DEFAULT NULL,
  profile_pic VARCHAR(255) DEFAULT NULL,
  is_active TINYINT(1) DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- Venues Table
CREATE TABLE IF NOT EXISTS venues (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  capacity INT DEFAULT 0,
  location VARCHAR(255),
  venue_type ENUM('indoor', 'outdoor', 'semi-outdoor') DEFAULT 'indoor',
  status ENUM('available', 'unavailable', 'maintenance') DEFAULT 'available',
  image VARCHAR(255) DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- Appointments Table
CREATE TABLE IF NOT EXISTS appointments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  reference_id VARCHAR(20) NOT NULL UNIQUE,
  user_id INT NOT NULL,
  venue_id INT NOT NULL,
  activity_name VARCHAR(255) NOT NULL,
  description TEXT,
  appointment_type ENUM(
    'Seminar', 'Workshop', 'Training', 'Ceremony',
    'Celebration', 'Sports Game', 'Meeting', 'Orientation',
    'Competition', 'Cultural Event', 'Others'
  ) NOT NULL,
  appointment_type_other VARCHAR(255) DEFAULT NULL,
  expected_attendees INT DEFAULT 0,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  status ENUM('pending', 'approved', 'rejected') DEFAULT 'pending',
  admin_remarks TEXT DEFAULT NULL,
  supporting_document VARCHAR(255) DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE CASCADE
);

-- Activity Logs Table
CREATE TABLE IF NOT EXISTS activity_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT DEFAULT NULL,
  action VARCHAR(255) NOT NULL,
  description TEXT,
  appointment_id INT DEFAULT NULL,
  ip_address VARCHAR(45) DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE SET NULL
);

-- Notifications Table
CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  type ENUM('info','success','warning','danger') DEFAULT 'info',
  is_read TINYINT(1) DEFAULT 0,
  appointment_id INT DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE SET NULL
);

-- Venue Availability Table (admin-defined time slots per venue)
CREATE TABLE IF NOT EXISTS venue_availability (
  id INT AUTO_INCREMENT PRIMARY KEY,
  venue_id INT NOT NULL,
  day_of_week TINYINT DEFAULT NULL COMMENT '0=Sun,1=Mon,...,6=Sat, NULL means specific date',
  specific_date DATE DEFAULT NULL COMMENT 'If set, overrides day_of_week for that exact date',
  slot_label VARCHAR(100) NOT NULL COMMENT 'e.g. Morning, Afternoon, Full Day',
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  is_blocked TINYINT(1) DEFAULT 0 COMMENT '1 = blocked/unavailable, 0 = available',
  notes VARCHAR(255) DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE CASCADE
);

-- =============================================
-- MIGRATION (run this if upgrading from v1/v2)
-- =============================================
-- ALTER TABLE notifications ADD COLUMN IF NOT EXISTS
--   type ENUM('info','success','warning','danger') DEFAULT 'info' AFTER message;
-- CREATE TABLE IF NOT EXISTS venue_availability (...) [see above]
-- =============================================
-- Insert Default Admin
INSERT INTO users (full_name, email, password, role) VALUES 
('System Administrator', 'admin@minsu.edu.ph', '$2a$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'admin');
-- Default admin password: password

-- Insert Default Venues
INSERT INTO venues (name, description, capacity, location, venue_type, status) VALUES
('Activity Center', 'Perfect for seminars, sports events, and large university gatherings. Indoor multi-purpose facility.', 2500, 'Main Campus North', 'indoor', 'available'),
('University Grandstand', 'Outdoor arena perfect for large ceremonies and sports events.', 5000, 'Athletic Campus', 'outdoor', 'available'),
('Oval & Athletic Field', 'Outdoor sports facility for track and field, intramural games and athletic competitions.', 10000, 'Athletic Campus', 'outdoor', 'available'),
('University Auditorium', 'Indoor theater perfect for academic presentations, cultural shows and ceremonies.', 500, 'Main Campus', 'indoor', 'available'),
-- Insert Default Availability Slots (Mon-Fri, 3 slots per day for all venues)
INSERT INTO venue_availability (venue_id, day_of_week, slot_label, start_time, end_time) 
SELECT v.id, d.dow, s.label, s.st, s.et
FROM venues v
CROSS JOIN (SELECT 1 AS dow UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5) d
CROSS JOIN (
  SELECT 'Morning' AS label, '08:00:00' AS st, '12:00:00' AS et
  UNION SELECT 'Afternoon', '13:00:00', '17:00:00'
  UNION SELECT 'Evening', '18:00:00', '22:00:00'
) s;


-- =============================================
-- v3 ADDITIONS
-- =============================================

-- Appointment history/audit trail
CREATE TABLE IF NOT EXISTS appointment_history (
  id INT AUTO_INCREMENT PRIMARY KEY,
  appointment_id INT NOT NULL,
  changed_by INT DEFAULT NULL,
  action ENUM('submitted','edited','cancelled','approved','rejected','broadcast') NOT NULL,
  old_status VARCHAR(50) DEFAULT NULL,
  new_status VARCHAR(50) DEFAULT NULL,
  notes TEXT DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE CASCADE,
  FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL
);

-- Email verification tokens
CREATE TABLE IF NOT EXISTS email_verifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  token VARCHAR(64) NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  used TINYINT(1) DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Broadcast announcements
CREATE TABLE IF NOT EXISTS announcements (
  id INT AUTO_INCREMENT PRIMARY KEY,
  admin_id INT NOT NULL,
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  target ENUM('all','students','staff') DEFAULT 'all',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Add cancellation & recurrence fields to appointments
ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS cancelled_at DATETIME DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS cancelled_by INT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS is_recurring TINYINT(1) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recurrence_type ENUM('weekly','biweekly') DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS recurrence_end_date DATE DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS recurrence_group_id VARCHAR(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS email_verified TINYINT(1) DEFAULT 0;

-- Add email_verified to users
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email_verified TINYINT(1) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS email_verified_at DATETIME DEFAULT NULL;

-- Make default admin verified
UPDATE users SET email_verified = 1, email_verified_at = NOW() WHERE role = 'admin';
