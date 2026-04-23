// routes/index.js — all non-auth routes (users, messages, missions, sos, notifications)
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const pool    = require('../db/database');          // MySQL pool
const { auth, role, blockFamily } = require('../middleware/auth');

const usersRouter    = express.Router();
const messagesRouter = express.Router();
const missionsRouter = express.Router();
const sosRouter      = express.Router();
const notifsRouter   = express.Router();

// ── USERS ─────────────────────────────────────────────────────────────────────

// GET /api/users — get all other users (excluding yourself)
usersRouter.get('/', auth, async (req, res) => {
  try {
    let query  = 'SELECT * FROM users WHERE id != ?';
    let params = [req.user.id];

    // Family members can only see soldiers and commanders
    if (req.user.role === 'family') {
      query  = "SELECT * FROM users WHERE id != ? AND role IN ('soldier','commander')";
    }

    const [rows] = await pool.query(query, params);

    // Remove password from every user before sending
    const safe = rows.map(u => {
      const { password, ...rest } = u;
      rest.settings = typeof rest.settings === 'string' ? JSON.parse(rest.settings) : rest.settings;
      return rest;
    });

    res.json(safe);
  } catch (err) {
    console.error('Get users error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// GET /api/users/:id — get one user by ID
usersRouter.get('/:id', auth, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const { password, ...safe } = rows[0];
    safe.settings = typeof safe.settings === 'string' ? JSON.parse(safe.settings) : safe.settings;
    res.json(safe);
  } catch (err) {
    console.error('Get user error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// PATCH /api/users/:id/role — admin only: change a user's role or unit
usersRouter.patch('/:id/role', auth, role('admin'), async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });

    const newRole = req.body.role || rows[0].role;
    const newUnit = req.body.unit !== undefined ? req.body.unit : rows[0].unit;

    await pool.query('UPDATE users SET role = ?, unit = ? WHERE id = ?', [newRole, newUnit, req.params.id]);

    const [updated] = await pool.query('SELECT * FROM users WHERE id = ?', [req.params.id]);
    const { password, ...safe } = updated[0];
    res.json(safe);
  } catch (err) {
    console.error('Update role error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// DELETE /api/users/:id — admin only: delete a user
usersRouter.delete('/:id', auth, role('admin'), async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'Cannot delete yourself' });
  try {
    const [rows] = await pool.query('SELECT id FROM users WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    await pool.query('DELETE FROM users WHERE id = ?', [req.params.id]);
    res.json({ message: 'User deleted' });
  } catch (err) {
    console.error('Delete user error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// ── MESSAGES ──────────────────────────────────────────────────────────────────

// GET /api/messages/unread/count — count unread messages for me
messagesRouter.get('/unread/count', auth, async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT COUNT(*) AS count FROM messages WHERE `to` = ? AND is_read = 0',
      [req.user.id]
    );
    res.json({ count: rows[0].count });
  } catch (err) {
    console.error('Unread count error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// GET /api/messages/count — count ALL messages (sent or received) for me
messagesRouter.get('/count', auth, async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT COUNT(*) AS count FROM messages WHERE `to` = ? OR `from` = ?',
      [req.user.id, req.user.id]
    );
    res.json({ count: rows[0].count });
  } catch (err) {
    console.error('Total message count error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// GET /api/messages/:partnerId — get conversation between me and another user
messagesRouter.get('/:partnerId', auth, async (req, res) => {
  try {
    const me      = req.user.id;
    const partner = req.params.partnerId;

    const [msgs] = await pool.query(
      `SELECT * FROM messages
       WHERE (\`from\` = ? AND \`to\` = ?) OR (\`from\` = ? AND \`to\` = ?)
       ORDER BY timestamp ASC`,
      [me, partner, partner, me]
    );

    // Mark messages sent to me as read
    await pool.query(
      'UPDATE messages SET is_read = 1 WHERE `to` = ? AND `from` = ?',
      [me, partner]
    );

    // Format the response to match the old field names the frontend expects
    const formatted = msgs.map(m => ({
      id:        m.id,
      from:      m.from,
      to:        m.to,
      text:      m.text,
      timestamp: m.timestamp,
      read:      m.is_read === 1,
    }));

    res.json(formatted);
  } catch (err) {
    console.error('Get messages error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// POST /api/messages — send a message via REST (Socket.IO also handles real-time)
messagesRouter.post('/', auth, async (req, res) => {
  const { to, text } = req.body;
  if (!to || !text?.trim()) return res.status(400).json({ error: 'Recipient and text required' });

  try {
    // Check recipient exists
    const [recipientRows] = await pool.query('SELECT * FROM users WHERE id = ?', [to]);
    if (recipientRows.length === 0) return res.status(404).json({ error: 'Recipient not found' });
    const recipient = recipientRows[0];

    // Family can't message other family or admin
    if (req.user.role === 'family' && (recipient.role === 'family' || recipient.role === 'admin'))
      return res.status(403).json({ error: 'Family members can only message soldiers and commanders' });

    const id  = uuidv4();
    const now = new Date();
    await pool.query(
      'INSERT INTO messages (id, `from`, `to`, text, timestamp, is_read) VALUES (?, ?, ?, ?, ?, 0)',
      [id, req.user.id, to, text.trim(), now]
    );

    res.status(201).json({ id, from: req.user.id, to, text: text.trim(), timestamp: now, read: false });
  } catch (err) {
    console.error('Send message error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// ── MISSIONS ──────────────────────────────────────────────────────────────────

// Helper: load missions with their updates attached
async function getMissionsWithUpdates() {
  const [missions] = await pool.query('SELECT * FROM missions ORDER BY created_at DESC');
  const [updates]  = await pool.query('SELECT * FROM mission_updates ORDER BY created_at ASC');

  // Attach updates array to each mission
  return missions.map(m => ({
    ...m,
    updates: updates
      .filter(u => u.mission_id === m.id)
      .map(u => ({ id: u.id, text: u.text, by: u.by_name, at: u.created_at })),
  }));
}

// GET /api/missions — get all missions (family blocked)
missionsRouter.get('/', auth, blockFamily, async (req, res) => {
  try {
    const missions = await getMissionsWithUpdates();
    res.json(missions);
  } catch (err) {
    console.error('Get missions error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// POST /api/missions — create a mission (commander/admin only)
missionsRouter.post('/', auth, blockFamily, role('commander', 'admin'), async (req, res) => {
  const { title, location, priority, status, description } = req.body;
  if (!title || !location) return res.status(400).json({ error: 'Title and location required' });

  try {
    // Get the creator's name
    const [creatorRows] = await pool.query('SELECT name FROM users WHERE id = ?', [req.user.id]);
    const creatorName   = creatorRows[0]?.name || 'Unknown';

    const id = uuidv4();
    await pool.query(
      `INSERT INTO missions (id, title, location, priority, status, description, created_by, created_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, title, location, priority || 'medium', status || 'pending', description || '', req.user.id, creatorName]
    );

    const missions = await getMissionsWithUpdates();
    const newMission = missions.find(m => m.id === id);
    res.status(201).json(newMission);
  } catch (err) {
    console.error('Create mission error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// POST /api/missions/:id/update — add a progress update to a mission
missionsRouter.post('/:id/update', auth, blockFamily, async (req, res) => {
  if (!req.body.text?.trim()) return res.status(400).json({ error: 'Update text required' });

  try {
    const [missionRows] = await pool.query('SELECT * FROM missions WHERE id = ?', [req.params.id]);
    if (missionRows.length === 0) return res.status(404).json({ error: 'Not found' });

    // Get sender's name
    const [senderRows] = await pool.query('SELECT name FROM users WHERE id = ?', [req.user.id]);
    const senderName   = senderRows[0]?.name || 'Unknown';

    // Only commanders/admins can change the status
    if (req.body.status && (req.user.role === 'commander' || req.user.role === 'admin')) {
      await pool.query('UPDATE missions SET status = ? WHERE id = ?', [req.body.status, req.params.id]);
    }

    await pool.query(
      'INSERT INTO mission_updates (id, mission_id, text, by_name) VALUES (?, ?, ?, ?)',
      [uuidv4(), req.params.id, req.body.text.trim(), senderName]
    );

    const missions   = await getMissionsWithUpdates();
    const updated    = missions.find(m => m.id === req.params.id);
    res.json(updated);
  } catch (err) {
    console.error('Mission update error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// DELETE /api/missions/:id — delete a mission (commander/admin only)
missionsRouter.delete('/:id', auth, blockFamily, role('commander', 'admin'), async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT id FROM missions WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    await pool.query('DELETE FROM missions WHERE id = ?', [req.params.id]); // mission_updates deleted via CASCADE
    res.json({ message: 'Deleted' });
  } catch (err) {
    console.error('Delete mission error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// ── SOS ───────────────────────────────────────────────────────────────────────

// GET /api/sos — get all SOS alerts (commanders/admins only)
sosRouter.get('/', auth, async (req, res) => {
  if (req.user.role === 'family') return res.status(403).json({ error: 'Access denied' });
  try {
    const [rows] = await pool.query('SELECT * FROM sos_alerts ORDER BY timestamp DESC');
    res.json(rows);
  } catch (err) {
    console.error('Get SOS error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// POST /api/sos — send an SOS alert
sosRouter.post('/', auth, async (req, res) => {
  if (req.user.role === 'family') return res.status(403).json({ error: 'Family members cannot send SOS' });

  try {
    const [senderRows] = await pool.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
    const sender       = senderRows[0];

    const id = uuidv4();
    await pool.query(
      `INSERT INTO sos_alerts (id, from_id, sender_name, sender_unit, location, message)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        id,
        req.user.id,
        sender?.name || 'Unknown',
        sender?.unit || '',
        req.body.location || sender?.unit || 'Unknown',
        req.body.message  || `EMERGENCY SOS from ${sender?.name}`,
      ]
    );

    const [newAlert] = await pool.query('SELECT * FROM sos_alerts WHERE id = ?', [id]);
    res.status(201).json(newAlert[0]);
  } catch (err) {
    console.error('Create SOS error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// PATCH /api/sos/:id/resolve — mark an SOS as resolved (commander/admin only)
sosRouter.patch('/:id/resolve', auth, async (req, res) => {
  if (req.user.role !== 'commander' && req.user.role !== 'admin')
    return res.status(403).json({ error: 'Only commanders can resolve SOS' });

  try {
    const [rows] = await pool.query('SELECT * FROM sos_alerts WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });

    const resolvedAt = new Date();
    await pool.query(
      'UPDATE sos_alerts SET resolved = 1, resolved_by = ?, resolved_at = ? WHERE id = ?',
      [req.user.name, resolvedAt, req.params.id]
    );

    const [updated] = await pool.query('SELECT * FROM sos_alerts WHERE id = ?', [req.params.id]);
    res.json(updated[0]);
  } catch (err) {
    console.error('Resolve SOS error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// ── NOTIFICATIONS ─────────────────────────────────────────────────────────────

// GET /api/notifications — get my notifications (newest 30)
notifsRouter.get('/', auth, async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30',
      [req.user.id]
    );
    res.json(rows);
  } catch (err) {
    console.error('Get notifications error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// POST /api/notifications/read-all — mark all my notifications as read
notifsRouter.post('/read-all', auth, async (req, res) => {
  try {
    await pool.query('UPDATE notifications SET is_read = 1 WHERE user_id = ?', [req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error('Read-all notifications error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// DELETE /api/notifications/clear — delete all my notifications
notifsRouter.delete('/clear', auth, async (req, res) => {
  try {
    await pool.query('DELETE FROM notifications WHERE user_id = ?', [req.user.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error('Clear notifications error:', err.message);
    res.status(500).json({ error: 'Server error.' });
  }
});

// ── HELPER: addNotification ────────────────────────────────────────────────────
// Called from server.js Socket.IO events to create a notification record in MySQL
async function addNotification(userId, title, body, type = 'info', href = null) {
  try {
    await pool.query(
      'INSERT INTO notifications (id, user_id, title, body, type, href) VALUES (?, ?, ?, ?, ?, ?)',
      [uuidv4(), userId, title, body, type, href]
    );
  } catch (err) {
    console.error('addNotification error:', err.message);
  }
}

module.exports = { usersRouter, messagesRouter, missionsRouter, sosRouter, notifsRouter, addNotification };
