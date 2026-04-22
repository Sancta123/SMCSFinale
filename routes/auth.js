// routes/auth.js
'use strict';
const router  = require('express').Router();
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const db      = require('../db/database');
const { auth } = require('../middleware/auth');
const { sendResetEmail } = require('../utils/mailer');
const SECRET = process.env.JWT_SECRET || 'smcs_army_secret';

router.post('/register', (req, res) => {
  const { name, username, email, password, role, unit } = req.body;
  if (!name?.trim() || !username?.trim() || !email?.trim() || !password)
    return res.status(400).json({ error: 'Name, username, email and password are required' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  if (db.users.find(u => u.username === username.trim()))
    return res.status(400).json({ error: 'Username already taken' });
  if (db.users.find(u => u.email === email.toLowerCase()))
    return res.status(400).json({ error: 'Email already registered' });
  const userRole = ['soldier','family'].includes(role) ? role : 'soldier';
  const initials = name.trim().split(' ').map(w => w[0]).join('').slice(0,2).toUpperCase();
  const newUser = {
    id: uuidv4(), name: name.trim(), username: username.trim(), email: email.toLowerCase(),
    password: bcrypt.hashSync(password, 10), role: userRole, unit: unit?.trim()||'',
    avatar: initials, bio: '', phone: '', status: 'offline',
    settings: { theme:'light', notifications:true, sounds:true, language:'en', font_size:'14' },
    createdAt: new Date().toISOString(),
  };
  db.users.push(newUser);
  res.status(201).json({ message: 'Account created successfully. You can now sign in.' });
});

router.post('/login', (req, res) => {
  const { username, password } = req.body;
  if (!username?.trim() || !password)
    return res.status(400).json({ error: 'Username and password are required' });
  const user = db.users.find(u => u.username === username.trim() || u.email === username.trim().toLowerCase());
  if (!user || !bcrypt.compareSync(password, user.password))
    return res.status(401).json({ error: 'Invalid username or password' });
  const token = jwt.sign({ id: user.id, role: user.role }, SECRET, { expiresIn: '24h' });
  const { password: _, ...safe } = user;
  res.json({ token, user: safe });
});

router.post('/forgot-password', async (req, res) => {
  const { username } = req.body;
  if (!username?.trim()) return res.status(400).json({ error: 'Please enter your username or email' });
  const user = db.users.find(u => u.username === username.trim() || u.email === username.trim().toLowerCase());
  if (!user) return res.json({ message: 'If that account exists, a code has been sent to the registered email.', emailSent: false, devToken: null });
  db.resetTokens = db.resetTokens.filter(t => t.userId !== user.id);
  const code = String(Math.floor(100000 + Math.random() * 900000));
  db.resetTokens.push({ userId: user.id, token: code, expires: Date.now() + 15*60*1000, createdAt: new Date().toISOString() });
  const masked = user.email.replace(/(.{2})(.*)(@.*)/, (_, a, b, c) => a + '*'.repeat(Math.max(b.length,3)) + c);
  const result = await sendResetEmail(user.email, user.name, code);
  if (result.sent) {
    return res.json({ message: `Reset code sent to ${masked}. Check your inbox and spam folder.`, emailSent: true, maskedEmail: masked, devToken: null });
  } else {
    console.log(`[DEV] Reset code for ${user.username}: ${code}`);
    return res.json({ message: `Email not configured — code shown for demo.`, emailSent: false, maskedEmail: masked, devToken: code, username: user.username });
  }
});

router.post('/resend-code', async (req, res) => {
  const { username } = req.body;
  if (!username?.trim()) return res.status(400).json({ error: 'Username required' });
  const user = db.users.find(u => u.username === username.trim() || u.email === username.trim().toLowerCase());
  if (!user) return res.status(400).json({ error: 'Account not found' });
  const existing = db.resetTokens.find(t => t.userId === user.id);
  if (existing) {
    const age = Date.now() - new Date(existing.createdAt).getTime();
    if (age < 60000) return res.status(429).json({ error: `Please wait ${Math.ceil((60000-age)/1000)}s before requesting another code` });
  }
  db.resetTokens = db.resetTokens.filter(t => t.userId !== user.id);
  const code = String(Math.floor(100000 + Math.random() * 900000));
  db.resetTokens.push({ userId: user.id, token: code, expires: Date.now() + 15*60*1000, createdAt: new Date().toISOString() });
  const masked = user.email.replace(/(.{2})(.*)(@.*)/, (_, a, b, c) => a + '*'.repeat(Math.max(b.length,3)) + c);
  const result = await sendResetEmail(user.email, user.name, code);
  if (result.sent) {
    return res.json({ message: `New code sent to ${masked}`, emailSent: true, devToken: null });
  } else {
    return res.json({ message: 'New code generated (dev mode)', emailSent: false, devToken: code });
  }
});

router.post('/verify-reset-token', (req, res) => {
  const { username, token } = req.body;
  if (!username?.trim() || !token?.trim()) return res.status(400).json({ error: 'Username and code required' });
  const user = db.users.find(u => u.username === username.trim() || u.email === username.trim().toLowerCase());
  if (!user) return res.status(400).json({ error: 'Invalid request' });
  const record = db.resetTokens.find(t => t.userId === user.id && t.token === token.trim());
  if (!record) return res.status(400).json({ error: 'Invalid reset code. Please check and try again.' });
  if (Date.now() > record.expires) { db.resetTokens = db.resetTokens.filter(t => t.userId !== user.id); return res.status(400).json({ error: 'Code has expired. Please request a new one.' }); }
  res.json({ valid: true, message: 'Code verified! Please set your new password.' });
});

router.post('/reset-password', (req, res) => {
  const { username, token, newPassword } = req.body;
  if (!username?.trim() || !token?.trim() || !newPassword) return res.status(400).json({ error: 'All fields are required' });
  if (newPassword.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  const user = db.users.find(u => u.username === username.trim() || u.email === username.trim().toLowerCase());
  if (!user) return res.status(400).json({ error: 'Invalid request' });
  const record = db.resetTokens.find(t => t.userId === user.id && t.token === token.trim());
  if (!record || Date.now() > record.expires) return res.status(400).json({ error: 'Invalid or expired code. Please start over.' });
  user.password = bcrypt.hashSync(newPassword, 10);
  db.resetTokens = db.resetTokens.filter(t => t.userId !== user.id);
  res.json({ message: 'Password reset successfully! You can now sign in.' });
});

router.post('/change-password', auth, (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body;
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Both fields are required' });
  if (newPassword.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
  if (confirmPassword && newPassword !== confirmPassword) return res.status(400).json({ error: 'New passwords do not match' });
  if (currentPassword === newPassword) return res.status(400).json({ error: 'New password must be different from current password' });
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (!bcrypt.compareSync(currentPassword, user.password)) return res.status(400).json({ error: 'Current password is incorrect' });
  user.password = bcrypt.hashSync(newPassword, 10);
  res.json({ message: 'Password changed successfully!' });
});

router.get('/me', auth, (req, res) => {
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  const { password, ...safe } = user;
  res.json(safe);
});

router.patch('/profile', auth, (req, res) => {
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  const { name, bio, phone, unit, email } = req.body;
  if (name?.trim()) { user.name = name.trim(); user.avatar = name.trim().split(' ').map(w=>w[0]).join('').slice(0,2).toUpperCase(); }
  if (bio  !== undefined) user.bio   = bio.trim();
  if (phone !== undefined) user.phone = phone.trim();
  if (unit  !== undefined) user.unit  = unit.trim();
  if (email?.trim()) {
    const e = email.trim().toLowerCase();
    if (db.users.find(u => u.email === e && u.id !== req.user.id)) return res.status(400).json({ error: 'Email already in use' });
    user.email = e;
  }
  const { password, ...safe } = user;
  res.json(safe);
});

router.patch('/settings', auth, (req, res) => {
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  user.settings = { ...(user.settings||{}), ...req.body };
  res.json({ settings: user.settings, message: 'Settings saved' });
});

module.exports = router;
