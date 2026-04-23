// server.js
require('dotenv').config();
const express    = require('express');
const http       = require('http');
const { Server } = require('socket.io');
const path       = require('path');
const cors       = require('cors');
const cookieParser = require('cookie-parser');        // reads cookies from requests
const pool       = require('./db/database');           // MySQL pool (also runs setup)
const { addNotification } = require('./routes/index');
const { requireLogin, requireAdmin } = require('./middleware/pageAuth'); // page protection

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*' } });
const PORT   = process.env.PORT || 5500;

// ── MIDDLEWARE ────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(cookieParser());                              // must be before routes that read cookies
app.use(express.static(path.join(__dirname, 'public')));

// ── API ROUTES ────────────────────────────────────────────────────────────────
app.use('/api/auth',          require('./routes/auth'));
const { usersRouter, messagesRouter, missionsRouter, sosRouter, notifsRouter } = require('./routes/index');
app.use('/api/users',         usersRouter);
app.use('/api/messages',      messagesRouter);
app.use('/api/missions',      missionsRouter);
app.use('/api/sos',           sosRouter);
app.use('/api/notifications', notifsRouter);

// ── PAGE ROUTES ───────────────────────────────────────────────────────────────
// Public pages — anyone can visit these
const publicPages = {
  '/':                'landing',
  '/home':            'landing',
  '/landing':         'landing',
  '/login':           'login',
  '/register':        'register',
  '/forgot-password': 'forgot-password',
  '/about':           'about',
};
Object.entries(publicPages).forEach(([route, file]) => {
  app.get(route, (req, res) => res.sendFile(path.join(__dirname, 'pages', `${file}.html`)));
});

// Protected pages — user must be logged in (requireLogin checks JWT cookie)
const protectedPages = {
  '/dashboard': 'dashboard',
  '/chat':      'chat',
  '/missions':  'missions',
  '/users':     'users',
  '/profile':   'profile',
  '/settings':  'settings',
};
Object.entries(protectedPages).forEach(([route, file]) => {
  app.get(route, requireLogin, (req, res) =>
    res.sendFile(path.join(__dirname, 'pages', `${file}.html`))
  );
});

// Admin-only page — must be logged in AND have role = admin
app.get('/admin', requireAdmin, (req, res) =>
  res.sendFile(path.join(__dirname, 'pages', 'admin.html'))
);

// ── SOCKET.IO ─────────────────────────────────────────────────────────────────
// Tracks which socket ID belongs to which user ID
const onlineSockets = {};

io.on('connection', socket => {

  // User announces who they are after connecting
  socket.on('auth', async userId => {
    onlineSockets[userId] = socket.id;

    // Mark user as online in MySQL
    try { await pool.query("UPDATE users SET status = 'online' WHERE id = ?", [userId]); } catch {}

    io.emit('user_status', { userId, status: 'online' });

    // Deliver any messages that were queued while this user was offline
    try {
      const [pending] = await pool.query('SELECT * FROM offline_queue WHERE `to` = ?', [userId]);
      if (pending.length > 0) {
        for (const row of pending) {
          socket.emit('new_message', JSON.parse(row.msg_json));
        }
        await pool.query('DELETE FROM offline_queue WHERE `to` = ?', [userId]);
      }
    } catch (err) {
      console.error('Offline queue delivery error:', err.message);
    }
  });

  // Real-time message
  socket.on('send_message', async msg => {
    // Save to MySQL messages table
    try {
      await pool.query(
        'INSERT INTO messages (id, `from`, `to`, text, timestamp, is_read) VALUES (?, ?, ?, ?, NOW(), 0)',
        [msg.id || require('uuid').v4(), msg.from, msg.to, msg.text]
      );
    } catch (err) {
      console.error('Socket save message error:', err.message);
    }

    const recipientSocket = onlineSockets[msg.to];
    if (recipientSocket) {
      // Recipient is online — deliver immediately
      io.to(recipientSocket).emit('new_message', msg);

      // Get sender name for the notification
      let senderName = 'Someone';
      try {
        const [rows] = await pool.query('SELECT name FROM users WHERE id = ?', [msg.from]);
        senderName = rows[0]?.name || 'Someone';
      } catch {}

      await addNotification(msg.to, '💬 New Message', `From ${senderName}`, 'message', '/chat');
    } else {
      // Recipient is offline — save to offline queue
      try {
        await pool.query(
          'INSERT INTO offline_queue (id, `from`, `to`, msg_json) VALUES (?, ?, ?, ?)',
          [require('uuid').v4(), msg.from, msg.to, JSON.stringify(msg)]
        );
      } catch (err) {
        console.error('Offline queue insert error:', err.message);
      }
    }

    // Tell the sender their message was received
    socket.emit('message_ack', msg);
  });

  // Typing indicator
  socket.on('typing', ({ to, fromName }) => {
    const s = onlineSockets[to];
    if (s) io.to(s).emit('typing', { fromName });
  });

  socket.on('stop_typing', ({ to }) => {
    const s = onlineSockets[to];
    if (s) io.to(s).emit('stop_typing');
  });

  // Mission broadcast
  socket.on('mission_broadcast', async mission => {
    socket.broadcast.emit('mission_update', mission);
    for (const uid of Object.keys(onlineSockets)) {
      try {
        const [rows] = await pool.query('SELECT role FROM users WHERE id = ?', [uid]);
        if (rows[0] && rows[0].role !== 'family') {
          await addNotification(uid, '🎯 Mission Update', mission.title, 'mission', '/missions');
          io.to(onlineSockets[uid]).emit('notification');
        }
      } catch {}
    }
  });

  // SOS broadcast
  socket.on('sos_broadcast', async alert => {
    for (const [uid, sid] of Object.entries(onlineSockets)) {
      try {
        const [rows] = await pool.query('SELECT role FROM users WHERE id = ?', [uid]);
        if (rows[0] && (rows[0].role === 'commander' || rows[0].role === 'admin')) {
          io.to(sid).emit('sos_alert', alert);
          await addNotification(uid, '🚨 SOS Alert', `From ${alert.senderName}`, 'danger', '/dashboard');
          io.to(sid).emit('notification');
        }
      } catch {}
    }
  });

  // User disconnects
  socket.on('disconnect', async () => {
    const userId = Object.keys(onlineSockets).find(k => onlineSockets[k] === socket.id);
    if (userId) {
      delete onlineSockets[userId];
      try { await pool.query("UPDATE users SET status = 'offline' WHERE id = ?", [userId]); } catch {}
      io.emit('user_status', { userId, status: 'offline' });
    }
  });
});

// ── START SERVER ──────────────────────────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`\n🎖️  SMCS running → http://localhost:${PORT}`);
  console.log(`📋 Login: soldier1 | commander1 | family1 | admin — password: password123\n`);
});
