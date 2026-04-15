// Middleware to check if user is authenticated
exports.isAuthenticated = (req, res, next) => {
  if (req.session && req.session.user) {
    return next();
  }
  req.flash('error', 'Please login to access this page.');
  res.redirect('/auth/login');
};

// Middleware to check if user is admin
exports.isAdmin = (req, res, next) => {
  if (req.session && req.session.user && req.session.user.role === 'admin') {
    return next();
  }
  req.flash('error', 'Access denied. Admin privileges required.');
  res.redirect('/');
};

// Middleware to check if user is regular user
exports.isUser = (req, res, next) => {
  if (req.session && req.session.user && req.session.user.role === 'user') {
    return next();
  }
  res.redirect('/admin/dashboard');
};

// Middleware to check if already logged in
exports.isNotAuthenticated = (req, res, next) => {
  if (!req.session || !req.session.user) {
    return next();
  }
  if (req.session.user.role === 'admin') {
    return res.redirect('/admin/dashboard');
  }
  return res.redirect('/user/dashboard');
};
