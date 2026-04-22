// routes/index.js — all non-auth routes
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = require('../db/database');
const { auth, role, blockFamily } = require('../middleware/auth');

const usersRouter = express.Router();
const messagesRouter = express.Router();
const missionsRouter = express.Router();
const sosRouter = express.Router();
const notifsRouter = express.Router();

// ─── USERS ───
usersRouter.get('/', auth, (req, res) => {
  let users = db.users.filter(u => u.id !== req.user.id);
  if (req.user.role === 'family') users = users.filter(u => u.role === 'soldier' || u.role === 'commander');
  res.json(users.map(({ password, ...u }) => u));
});
usersRouter.get('/:id', auth, (req, res) => {
  const u = db.users.find(u => u.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'Not found' });
  const { password, ...safe } = u; res.json(safe);
});
usersRouter.patch('/:id/role', auth, role('admin'), (req, res) => {
  const u = db.users.find(u => u.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'Not found' });
  if (req.body.role) u.role = req.body.role;
  if (req.body.unit !== undefined) u.unit = req.body.unit;
  const { password, ...safe } = u; res.json(safe);
});
usersRouter.delete('/:id', auth, role('admin'), (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'Cannot delete yourself' });
  const idx = db.users.findIndex(u => u.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  db.users.splice(idx, 1); res.json({ message: 'User deleted' });
});

// ─── MESSAGES ───
messagesRouter.get('/:partnerId', auth, (req, res) => {
  const msgs = db.messages
    .filter(m => (m.from===req.user.id&&m.to===req.params.partnerId)||(m.from===req.params.partnerId&&m.to===req.user.id))
    .sort((a,b) => new Date(a.timestamp)-new Date(b.timestamp));
  msgs.forEach(m => { if (m.to === req.user.id) m.read = true; });
  res.json(msgs);
});
messagesRouter.post('/', auth, (req, res) => {
  const { to, text } = req.body;
  if (!to || !text?.trim()) return res.status(400).json({ error: 'Recipient and text required' });
  const recipient = db.users.find(u => u.id === to);
  if (!recipient) return res.status(404).json({ error: 'Recipient not found' });
  if (req.user.role === 'family' && (recipient.role === 'family' || recipient.role === 'admin'))
    return res.status(403).json({ error: 'Family members can only message soldiers and commanders' });
  const msg = { id:uuidv4(), from:req.user.id, to, text:text.trim(), timestamp:new Date().toISOString(), read:false };
  db.messages.push(msg);
  res.status(201).json(msg);
});
messagesRouter.get('/unread/count', auth, (req, res) => {
  res.json({ count: db.messages.filter(m => m.to===req.user.id && !m.read).length });
});

// ─── MISSIONS (family BLOCKED at API level) ───
missionsRouter.get('/', auth, blockFamily, (req, res) => res.json(db.missions));
missionsRouter.post('/', auth, blockFamily, role('commander','admin'), (req, res) => {
  const { title, location, priority, status, description } = req.body;
  if (!title||!location) return res.status(400).json({ error: 'Title and location required' });
  const creator = db.users.find(u => u.id === req.user.id);
  const m = { id:uuidv4(), title, location, priority:priority||'medium', status:status||'pending',
    description:description||'', createdBy:req.user.id, createdByName:creator?.name||'Unknown',
    createdAt:new Date().toISOString(), updates:[] };
  db.missions.unshift(m); res.status(201).json(m);
});
missionsRouter.post('/:id/update', auth, blockFamily, (req, res) => {
  const m = db.missions.find(m => m.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Not found' });
  if (!req.body.text?.trim()) return res.status(400).json({ error: 'Update text required' });
  const sender = db.users.find(u => u.id === req.user.id);
  if (req.body.status && (req.user.role==='commander'||req.user.role==='admin')) m.status = req.body.status;
  m.updates.push({ id:uuidv4(), text:req.body.text.trim(), by:sender?.name||'Unknown', at:new Date().toISOString() });
  res.json(m);
});
missionsRouter.delete('/:id', auth, blockFamily, role('commander','admin'), (req, res) => {
  const idx = db.missions.findIndex(m => m.id === req.params.id);
  if (idx===-1) return res.status(404).json({ error: 'Not found' });
  db.missions.splice(idx,1); res.json({ message: 'Deleted' });
});

// ─── SOS ───
sosRouter.get('/', auth, (req, res) => {
  if (req.user.role === 'family') return res.status(403).json({ error: 'Access denied' });
  res.json(db.sosAlerts);
});
sosRouter.post('/', auth, (req, res) => {
  if (req.user.role === 'family') return res.status(403).json({ error: 'Family members cannot send SOS' });
  const sender = db.users.find(u => u.id === req.user.id);
  const alert = { id:uuidv4(), fromId:req.user.id, senderName:sender?.name, senderUnit:sender?.unit||'',
    location:req.body.location||sender?.unit||'Unknown', message:req.body.message||`EMERGENCY SOS from ${sender?.name}`,
    timestamp:new Date().toISOString(), resolved:false };
  db.sosAlerts.unshift(alert); res.status(201).json(alert);
});
sosRouter.patch('/:id/resolve', auth, (req, res) => {
  if (req.user.role!=='commander'&&req.user.role!=='admin')
    return res.status(403).json({ error: 'Only commanders can resolve SOS' });
  const a = db.sosAlerts.find(a => a.id === req.params.id);
  if (!a) return res.status(404).json({ error: 'Not found' });
  a.resolved = true; a.resolvedBy = req.user.name; a.resolvedAt = new Date().toISOString();
  res.json(a);
});

// ─── NOTIFICATIONS ───
notifsRouter.get('/', auth, (req, res) => {
  res.json(db.notifications.filter(n => n.userId === req.user.id).slice(0,30));
});
notifsRouter.post('/read-all', auth, (req, res) => {
  db.notifications.filter(n => n.userId===req.user.id).forEach(n => n.read=true);
  res.json({ ok: true });
});
notifsRouter.delete('/clear', auth, (req, res) => {
  db.notifications = db.notifications.filter(n => n.userId !== req.user.id);
  res.json({ ok: true });
});

function addNotification(userId, title, body, type='info', href=null) {
  db.notifications.unshift({ id:uuidv4(), userId, title, body, type, href, read:false, createdAt:new Date().toISOString() });
}

module.exports = { usersRouter, messagesRouter, missionsRouter, sosRouter, notifsRouter, addNotification };
