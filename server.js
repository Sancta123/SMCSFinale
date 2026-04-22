// server.js
require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const cors = require('cors');
const db = require('./db/database');
const { addNotification } = require('./routes/index');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin:'*' } });
const PORT = process.env.PORT || 5500;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── API ROUTES ───
app.use('/api/auth',          require('./routes/auth'));
const { usersRouter, messagesRouter, missionsRouter, sosRouter, notifsRouter } = require('./routes/index');
app.use('/api/users',         usersRouter);
app.use('/api/messages',      messagesRouter);
app.use('/api/missions',      missionsRouter);
app.use('/api/sos',           sosRouter);
app.use('/api/notifications', notifsRouter);

// ─── PAGE ROUTES ───
const pages = {
  '/':                'landing',   // Landing page is now the front page
  '/home':            'landing',
  '/login':           'login',
  '/register':        'register',
  '/forgot-password': 'forgot-password',
  '/dashboard':       'dashboard',
  '/chat':            'chat',
  '/missions':        'missions',
  '/users':           'users',
  '/profile':         'profile',
  '/settings':        'settings',
  '/admin':           'admin',
  '/landing':         'landing',
  '/about':           'about',
};
Object.entries(pages).forEach(([route, file]) => {
  app.get(route, (req, res) => res.sendFile(path.join(__dirname, 'pages', `${file}.html`)));
});

// ─── SOCKET.IO ───
const onlineSockets = {};

io.on('connection', socket => {
  socket.on('auth', userId => {
    onlineSockets[userId] = socket.id;
    const user = db.users.find(u => u.id === userId);
    if (user) user.status = 'online';
    io.emit('user_status', { userId, status:'online' });

    // Deliver offline queue
    const pending = db.offlineQueue.filter(m => m.to === userId);
    if (pending.length) {
      pending.forEach(m => socket.emit('new_message', m));
      db.offlineQueue = db.offlineQueue.filter(m => m.to !== userId);
    }
  });

  socket.on('send_message', msg => {
    db.messages.push({ ...msg, read:false });
    const s = onlineSockets[msg.to];
    if (s) {
      io.to(s).emit('new_message', msg);
      const sender = db.users.find(u => u.id === msg.from);
      addNotification(msg.to, '💬 New Message', `From ${sender?.name||'someone'}`, 'message', '/chat');
      io.to(s).emit('notification', db.notifications.find(n => n.userId===msg.to));
    } else {
      db.offlineQueue.push(msg);
    }
    socket.emit('message_ack', msg);
  });

  socket.on('typing', ({ to, fromName }) => {
    const s = onlineSockets[to]; if (s) io.to(s).emit('typing', { fromName });
  });
  socket.on('stop_typing', ({ to }) => {
    const s = onlineSockets[to]; if (s) io.to(s).emit('stop_typing');
  });

  socket.on('mission_broadcast', mission => {
    socket.broadcast.emit('mission_update', mission);
    Object.keys(onlineSockets).forEach(uid => {
      const u = db.users.find(x => x.id === uid);
      if (u && u.role !== 'family') {
        addNotification(uid, '🎯 Mission Update', mission.title, 'mission', '/missions');
        io.to(onlineSockets[uid]).emit('notification', db.notifications.find(n => n.userId===uid));
      }
    });
  });

  socket.on('sos_broadcast', alert => {
    Object.entries(onlineSockets).forEach(([uid, sid]) => {
      const u = db.users.find(x => x.id === uid);
      if (u && (u.role==='commander'||u.role==='admin')) {
        io.to(sid).emit('sos_alert', alert);
        addNotification(uid, '🚨 SOS Alert', `From ${alert.senderName}`, 'danger', '/dashboard');
        io.to(sid).emit('notification', db.notifications.find(n => n.userId===uid));
      }
    });
  });

  socket.on('disconnect', () => {
    const userId = Object.keys(onlineSockets).find(k => onlineSockets[k] === socket.id);
    if (userId) {
      delete onlineSockets[userId];
      const user = db.users.find(u => u.id === userId);
      if (user) user.status = 'offline';
      io.emit('user_status', { userId, status:'offline' });
    }
  });
});

server.listen(PORT, () => {
  console.log(`\n🎖️  SMCS running → http://localhost:${PORT}`);
  console.log(`📋 Login: soldier1 | commander1 | family1 | admin — password: password123\n`);
});
