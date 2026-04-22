// middleware/auth.js
const jwt = require('jsonwebtoken');
const db = require('../db/database');
const JWT_SECRET = process.env.JWT_SECRET || 'smcs_army_secret';

function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token provided' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = db.users.find(u => u.id === decoded.id);
    if (!user) return res.status(401).json({ error: 'User not found' });
    req.user = { id: user.id, role: user.role, name: user.name };
    next();
  } catch { return res.status(401).json({ error: 'Invalid or expired token' }); }
}

function role(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role))
      return res.status(403).json({ error: 'Access denied' });
    next();
  };
}

function blockFamily(req, res, next) {
  if (req.user.role === 'family')
    return res.status(403).json({ error: 'Family members cannot access mission data' });
  next();
}

module.exports = { auth, role, blockFamily };
