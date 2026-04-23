// middleware/pageAuth.js
// This middleware protects HTML pages on the server side.
// If someone tries to visit /dashboard without being logged in,
// they get redirected to /login instead of seeing the page.

const jwt = require('jsonwebtoken');
const JWT_SECRET = process.env.JWT_SECRET || 'smcs_army_secret';

// ── requireLogin ──────────────────────────────────────────────────────────────
// Use this on any page route that needs the user to be logged in.
// It reads the JWT token from the browser cookie (set during login).
function requireLogin(req, res, next) {
  // Tell browser NOT to cache this page (fixes the "back button after logout" issue)
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');

  const token = req.cookies && req.cookies.smcs_token;

  // No cookie = not logged in → redirect to login
  // We add ?expired=1 so the login page clears any old localStorage token
  if (!token) {
    return res.redirect('/login?expired=1');
  }

  try {
    // Verify the token is valid and not expired
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded; // Save user info for the next function if needed
    next();             // Token is good → serve the page
  } catch (err) {
    // Token is invalid or expired → clear cookie and go to login
    res.clearCookie('smcs_token');
    return res.redirect('/login?expired=1');
  }
}

// ── requireAdmin ──────────────────────────────────────────────────────────────
// Use this on the /admin page. User must be logged in AND have role = 'admin'.
function requireAdmin(req, res, next) {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');

  const token = req.cookies && req.cookies.smcs_token;

  if (!token) {
    return res.redirect('/login');
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.role !== 'admin') {
      // Logged in but not an admin → send them to their dashboard
      return res.redirect('/dashboard');
    }
    req.user = decoded;
    next();
  } catch (err) {
    res.clearCookie('smcs_token');
    return res.redirect('/login');
  }
}

module.exports = { requireLogin, requireAdmin };
