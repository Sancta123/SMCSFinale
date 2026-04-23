// routes/auth.js
'use strict';
const router  = require('express').Router();
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const pool    = require('../db/database');          // MySQL pool
const { auth } = require('../middleware/auth');
const { sendResetEmail } = require('../utils/mailer');

const SECRET = process.env.JWT_SECRET || 'smcs_army_secret';

// Helper: how long the JWT cookie lives (7 days in milliseconds)
const COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

// ── REGISTER ─────────────────────────────────────────────────────────────────
router.post('/register', async (req, res) => {
  const { name, username, email, password, role, unit } = req.body;

  // Basic validation
  if (!name?.trim() || !username?.trim() || !email?.trim() || !password)
    return res.status(400).json({ error: 'Name, username, email and password are required' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters' });

  try {
    // Check if username is taken
    const [existingUser] = await pool.query('SELECT id FROM users WHERE username = ?', [username.trim()]);
    if (existingUser.length > 0)
      return res.status(400).json({ error: 'Username already taken' });

    // Check if email is taken
    const [existingEmail] = await pool.query('SELECT id FROM users WHERE email = ?', [email.toLowerCase()]);
    if (existingEmail.length > 0)
      return res.status(400).json({ error: 'Email already registered' });

    // Only allow soldier or family on self-register (commanders/admins added by admin)
    const userRole = ['soldier', 'family'].includes(role) ? role : 'soldier';

    // Build initials for avatar (e.g. "James Carter" → "JC")
    const initials = name.trim().split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();

    const defaultSettings = JSON.stringify({ theme: 'light', notifications: true, sounds: true, language: 'en', font_size: '14' });

    // Save to MySQL
    await pool.query(
      `INSERT INTO users (id, name, username, email, password, role, unit, avatar, bio, phone, status, settings)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', '', 'offline', ?)`,
      [uuidv4(), name.trim(), username.trim(), email.toLowerCase(), bcrypt.hashSync(password, 10), userRole, unit?.trim() || '', initials, defaultSettings]
    );

    res.status(201).json({ message: 'Account created successfully. You can now sign in.' });
  } catch (err) {
    console.error('Register error:', err.message);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── LOGIN ─────────────────────────────────────────────────────────────────────
router.post('/login', async (req, res) => {
  const { username, password } = req.body;

  if (!username?.trim() || !password)
    return res.status(400).json({ error: 'Username and password are required' });

  try {
    // Find user by username OR email
    const [rows] = await pool.query(
      'SELECT * FROM users WHERE username = ? OR email = ?',
      [username.trim(), username.trim().toLowerCase()]
    );

    const user = rows[0];
    if (!user || !bcrypt.compareSync(password, user.password))
      return res.status(401).json({ error: 'Invalid username or password' });

    // Generate JWT token
    const token = jwt.sign({ id: user.id, role: user.role }, SECRET, { expiresIn: '7d' });

    // Set token as an HttpOnly cookie (the browser sends this automatically on every request)
    // HttpOnly = JavaScript on the page cannot read it → more secure
    res.cookie('smcs_token', token, {
      httpOnly: true,
      maxAge: COOKIE_MAX_AGE,
      sameSite: 'lax',
      path: '/'
    });

    // Also return token + user in JSON (the client-side JS still needs user info for display)
    const { password: _, ...safeUser } = user;
    safeUser.settings = typeof safeUser.settings === 'string' ? JSON.parse(safeUser.settings) : safeUser.settings;

    res.json({ token, user: safeUser });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── LOGOUT ───────────────────────────────────────────────────────────────────
// Clears the cookie so the browser no longer sends it
router.post('/logout', (req, res) => {
  res.clearCookie('smcs_token', { path: '/' });
  res.json({ message: 'Logged out successfully.' });
});

// ── FORGOT PASSWORD ───────────────────────────────────────────────────────────
router.post('/forgot-password', async (req, res) => {
  const { username } = req.body;
  if (!username?.trim()) return res.status(400).json({ error: 'Please enter your username or email' });

  try {
    const [rows] = await pool.query(
      'SELECT * FROM users WHERE username = ? OR email = ?',
      [username.trim(), username.trim().toLowerCase()]
    );
    const user = rows[0];

    // Don't reveal if account exists (security best practice)
    if (!user) return res.json({ message: 'If that account exists, a code has been sent to the registered email.', emailSent: false, devToken: null });

    // Remove any old reset token for this user
    await pool.query('DELETE FROM reset_tokens WHERE user_id = ?', [user.id]);

    // Generate a 6-digit code
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expires = Date.now() + 15 * 60 * 1000; // 15 minutes from now

    await pool.query(
      'INSERT INTO reset_tokens (id, user_id, token, expires_at) VALUES (?, ?, ?, ?)',
      [uuidv4(), user.id, code, expires]
    );

    const masked = user.email.replace(/(.{2})(.*)(@.*)/, (_, a, b, c) => a + '*'.repeat(Math.max(b.length, 3)) + c);
    const result = await sendResetEmail(user.email, user.name, code);

    if (result.sent) {
      return res.json({ message: `Reset code sent to ${masked}. Check your inbox and spam folder.`, emailSent: true, maskedEmail: masked, devToken: null });
    } else {
      console.log(`[DEV] Reset code for ${user.username}: ${code}`);
      return res.json({ message: 'Email not configured — code shown for demo.', emailSent: false, maskedEmail: masked, devToken: code, username: user.username });
    }
  } catch (err) {
    console.error('Forgot-password error:', err.message);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── RESEND CODE ────────────────────────────────────────────────────────────────
router.post('/resend-code', async (req, res) => {
  const { username } = req.body;
  if (!username?.trim()) return res.status(400).json({ error: 'Username required' });

  try {
    const [rows] = await pool.query(
      'SELECT * FROM users WHERE username = ? OR email = ?',
      [username.trim(), username.trim().toLowerCase()]
    );
    const user = rows[0];
    if (!user) return res.status(400).json({ error: 'Account not found' });

    // Rate-limit: only allow a new code every 60 seconds
    const [existing] = await pool.query('SELECT * FROM reset_tokens WHERE user_id = ?', [user.id]);
    if (existing.length > 0) {
      const age = Date.now() - new Date(existing[0].created_at).getTime();
      if (age < 60000) return res.status(429).json({ error: `Please wait ${Math.ceil((60000 - age) / 1000)}s before requesting another code` });
    }

    // Delete old token and create a new one
    await pool.query('DELETE FROM reset_tokens WHERE user_id = ?', [user.id]);
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expires = Date.now() + 15 * 60 * 1000;
    await pool.query('INSERT INTO reset_tokens (id, user_id, token, expires_at) VALUES (?, ?, ?, ?)', [uuidv4(), user.id, code, expires]);

    const masked = user.email.replace(/(.{2})(.*)(@.*)/, (_, a, b, c) => a + '*'.repeat(Math.max(b.length, 3)) + c);
    const result = await sendResetEmail(user.email, user.name, code);

    if (result.sent) {
      return res.json({ message: `New code sent to ${masked}`, emailSent: true, devToken: null });
    } else {
      return res.json({ message: 'New code generated (dev mode)', emailSent: false, devToken: code });
    }
  } catch (err) {
    console.error('Resend-code error:', err.message);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── VERIFY RESET TOKEN ────────────────────────────────────────────────────────
router.post('/verify-reset-token', async (req, res) => {
  const { username, token } = req.body;
  if (!username?.trim() || !token?.trim()) return res.status(400).json({ error: 'Username and code required' });

  try {
    const [userRows] = await pool.query(
      'SELECT * FROM users WHERE username = ? OR email = ?',
      [username.trim(), username.trim().toLowerCase()]
    );
    const user = userRows[0];
    if (!user) return res.status(400).json({ error: 'Invalid request' });

    const [tokenRows] = await pool.query(
      'SELECT * FROM reset_tokens WHERE user_id = ? AND token = ?',
      [user.id, token.trim()]
    );
    const record = tokenRows[0];
    if (!record) return res.status(400).json({ error: 'Invalid reset code. Please check and try again.' });
    if (Date.now() > record.expires_at) {
      await pool.query('DELETE FROM reset_tokens WHERE user_id = ?', [user.id]);
      return res.status(400).json({ error: 'Code has expired. Please request a new one.' });
    }

    res.json({ valid: true, message: 'Code verified! Please set your new password.' });
  } catch (err) {
    console.error('Verify-token error:', err.message);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── RESET PASSWORD ─────────────────────────────────────────────────────────────
router.post('/reset-password', async (req, res) => {
  const { username, token, newPassword } = req.body;
  if (!username?.trim() || !token?.trim() || !newPassword) return res.status(400).json({ error: 'All fields are required' });
  if (newPassword.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });

  try {
    const [userRows] = await pool.query(
      'SELECT * FROM users WHERE username = ? OR email = ?',
      [username.trim(), username.trim().toLowerCase()]
    );
    const user = userRows[0];
    if (!user) return res.status(400).json({ error: 'Invalid request' });

    const [tokenRows] = await pool.query(
      'SELECT * FROM reset_tokens WHERE user_id = ? AND token = ?',
      [user.id, token.trim()]
    );
    const record = tokenRows[0];
    if (!record || Date.now() > record.expires_at) return res.status(400).json({ error: 'Invalid or expired code. Please start over.' });

    // Update the password and delete the reset token
    await pool.query('UPDATE users SET password = ? WHERE id = ?', [bcrypt.hashSync(newPassword, 10), user.id]);
    await pool.query('DELETE FROM reset_tokens WHERE user_id = ?', [user.id]);

    res.json({ message: 'Password reset successfully! You can now sign in.' });
  } catch (err) {
    console.error('Reset-password error:', err.message);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── CHANGE PASSWORD (logged in) ───────────────────────────────────────────────
router.post('/change-password', auth, async (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body;
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Both fields are required' });
  if (newPassword.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
  if (confirmPassword && newPassword !== confirmPassword) return res.status(400).json({ error: 'New passwords do not match' });
  if (currentPassword === newPassword) return res.status(400).json({ error: 'New password must be different from current password' });

  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
    const user = rows[0];
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (!bcrypt.compareSync(currentPassword, user.password)) return res.status(400).json({ error: 'Current password is incorrect' });

    await pool.query('UPDATE users SET password = ? WHERE id = ?', [bcrypt.hashSync(newPassword, 10), user.id]);
    res.json({ message: 'Password changed successfully!' });
  } catch (err) {
    console.error('Change-password error:', err.message);
    res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// ── GET MY PROFILE ────────────────────────────────────────────────────────────
router.get('/me', auth, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
    const user = rows[0];
    if (!user) return res.status(404).json({ error: 'Not found' });
    const { password, ...safe } = user;
    safe.settings = typeof safe.settings === 'string' ? JSON.parse(safe.settings) : safe.settings;
    res.json(safe);
  } catch (err) {
    console.error('Get-me error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

const multer = require('multer');
const path = require('path');
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, path.join(__dirname, '../public/uploads/avatars'));
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'avatar-' + uniqueSuffix + path.extname(file.originalname));
  }
});
const upload = multer({ 
  storage: storage,
  limits: { fileSize: 5 * 1024 * 1024 } // 5MB limit
});

// ── UPDATE PROFILE ────────────────────────────────────────────────────────────
router.patch('/profile', auth, upload.single('avatar'), async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
    const user = rows[0];
    if (!user) return res.status(404).json({ error: 'Not found' });

    const { name, bio, phone, unit, email } = req.body;

    let newName    = user.name;
    let newAvatar  = user.avatar;
    let newBio     = user.bio;
    let newPhone   = user.phone;
    let newUnit    = user.unit;
    let newEmail   = user.email;

    if (name?.trim()) {
      newName   = name.trim();
      // Only generate initials if they don't already have a custom image
      if (!newAvatar.startsWith('/') && !newAvatar.startsWith('http')) {
        newAvatar = newName.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
      }
    }
    
    if (req.file) {
      newAvatar = '/uploads/avatars/' + req.file.filename;
    }

    if (bio   !== undefined && bio   !== null) newBio   = bio.trim();
    if (phone !== undefined && phone !== null) newPhone = phone.trim();
    if (unit  !== undefined && unit  !== null) newUnit  = unit.trim();
    
    if (email?.trim()) {
      newEmail = email.trim().toLowerCase();
      const [taken] = await pool.query('SELECT id FROM users WHERE email = ? AND id != ?', [newEmail, user.id]);
      if (taken.length > 0) return res.status(400).json({ error: 'Email already in use' });
    }

    await pool.query(
      'UPDATE users SET name = ?, avatar = ?, bio = ?, phone = ?, unit = ?, email = ? WHERE id = ?',
      [newName, newAvatar, newBio, newPhone, newUnit, newEmail, user.id]
    );

    const [updated] = await pool.query('SELECT * FROM users WHERE id = ?', [user.id]);
    const { password, ...safe } = updated[0];
    safe.settings = typeof safe.settings === 'string' ? JSON.parse(safe.settings) : safe.settings;
    res.json(safe);
  } catch (err) {
    console.error('Update-profile error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// ── UPDATE SETTINGS ───────────────────────────────────────────────────────────
router.patch('/settings', auth, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT settings FROM users WHERE id = ?', [req.user.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });

    const current = typeof rows[0].settings === 'string' ? JSON.parse(rows[0].settings) : rows[0].settings || {};
    const merged  = { ...current, ...req.body };

    await pool.query('UPDATE users SET settings = ? WHERE id = ?', [JSON.stringify(merged), req.user.id]);
    res.json({ settings: merged, message: 'Settings saved' });
  } catch (err) {
    console.error('Update-settings error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

module.exports = router;
