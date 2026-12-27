const express = require('express'), http = require('http'), fs = require('fs');
const crypto = require('crypto'), path = require('path');
const { Server } = require('socket.io');
const app = express(), server = http.createServer(app), io = new Server(server);
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- storage (JSON file) and secret ----------
const DB = path.join(__dirname, 'data.json'), KEY = path.join(__dirname, '.secret');
const db = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : { users: [], projects: [], tasks: [], notes: [] };
const save = () => { fs.writeFileSync(DB + '.tmp', JSON.stringify(db)); fs.renameSync(DB + '.tmp', DB); };
if (!fs.existsSync(KEY)) fs.writeFileSync(KEY, crypto.randomBytes(32).toString('hex'));
const SECRET = fs.readFileSync(KEY, 'utf8');
const id = () => crypto.randomUUID();
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const fail = (status, msg) => { throw Object.assign(new Error(msg), { status }); };

// ---------- auth ----------
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const token = uid => { const p = `${uid}.${Date.now() + 7 * 864e5}`; return `${p}.${sign(p)}`; };
function userFrom(t) {
  const [uid, exp, sig] = String(t || '').split('.');
  return sig && sig === sign(`${uid}.${exp}`) && +exp > Date.now() ? db.users.find(u => u.id === uid) : null;
}
const pub = u => u && { id: u.id, name: u.name, email: u.email };

app.post('/api/register', (req, res) => {
  const name = str(req.body.name, 40), email = str(req.body.email).toLowerCase(), pw = String(req.body.password || '');
  if (!name || !/^\S+@\S+\.\S+$/.test(email) || pw.length < 6) fail(400, 'Enter a name, a valid email and a password of 6+ characters');
  if (db.users.some(u => u.email === email)) fail(400, 'That email is already registered');
  const salt = crypto.randomBytes(16).toString('hex');
  const u = { id: id(), name, email, salt, hash: hash(pw, salt) };
  db.users.push(u); save();
  res.json({ token: token(u.id) });
});
app.post('/api/login', (req, res) => {
  const u = db.users.find(x => x.email === str(req.body.email).toLowerCase());
  if (!u || hash(String(req.body.password || ''), u.salt) !== u.hash) fail(401, 'Wrong email or password');
  res.json({ token: token(u.id) });
});
app.use('/api', (req, res, next) => {
  req.user = userFrom((req.headers.authorization || '').replace('Bearer ', ''));
  req.user ? next() : res.status(401).json({ error: 'Please sign in' });
});

// ---------- helpers ----------
const project = (pid, uid) => db.projects.find(p => p.id === pid && p.members.includes(uid)) || fail(404, 'Project not found');
const task = (tid, uid) => { const t = db.tasks.find(x => x.id === tid) || fail(404, 'Task not found'); return { t, p: project(t.pid, uid) }; };
function log(p, user, text) {
  p.activity.unshift({ text: `${user.name} ${text}`, at: Date.now() });
  p.activity.length = Math.min(p.activity.length, 40);
}
function notify(uid, from, text, pid) {
  if (!uid || uid === from) return;
  db.notes.push({ id: id(), uid, text, pid, at: Date.now(), read: false });
  io.to('u:' + uid).emit('notify', text);
}
const changed = p => { save(); io.to('p:' + p.id).emit('refresh', p.id); };

// ---------- projects ----------
app.get('/api/me', (req, res) => res.json({
  user: pub(req.user),
  projects: db.projects.filter(p => p.members.includes(req.user.id)).map(p => ({ id: p.id, name: p.name })),
  notes: db.notes.filter(n => n.uid === req.user.id).slice(-20).reverse()
}));
app.post('/api/notes/read', (req, res) => {
  db.notes.forEach(n => { if (n.uid === req.user.id) n.read = true; }); save(); res.json({});
});
app.post('/api/projects', (req, res) => {
  const name = str(req.body.name, 60) || fail(400, 'Project name is required');
  const p = { id: id(), name, owner: req.user.id, members: [req.user.id], activity: [] };
  log(p, req.user, 'created the project'); db.projects.push(p); save(); res.json(p);
});
app.get('/api/projects/:pid', (req, res) => {
  const p = project(req.params.pid, req.user.id);
  res.json({ project: p, members: p.members.map(m => pub(db.users.find(u => u.id === m))), tasks: db.tasks.filter(t => t.pid === p.id) });
});
app.delete('/api/projects/:pid', (req, res) => {
  const p = project(req.params.pid, req.user.id);
  if (p.owner !== req.user.id) fail(403, 'Only the owner can delete this project');
  db.projects = db.projects.filter(x => x !== p);
  db.tasks = db.tasks.filter(t => t.pid !== p.id);
  changed(p); res.json({});
});
app.post('/api/projects/:pid/members', (req, res) => {
  const p = project(req.params.pid, req.user.id);
  const u = db.users.find(x => x.email === str(req.body.email).toLowerCase()) || fail(404, 'No account with that email. Ask them to register first');
  if (p.members.includes(u.id)) fail(400, 'Already a member');
  p.members.push(u.id); log(p, req.user, `added ${u.name}`);
  notify(u.id, req.user.id, `${req.user.name} added you to ${p.name}`, p.id);
  changed(p); res.json({});
});

// ---------- messages ----------
app.post('/api/projects/:pid/notify', (req, res) => {
  const p = project(req.params.pid, req.user.id);
  const text = str(req.body.text, 300) || fail(400, 'Write a message first');
  const to = (req.body.to ? p.members.filter(m => m === req.body.to) : p.members).filter(m => m !== req.user.id);
  if (!to.length) fail(400, 'No one to notify. Invite a member first');
  to.forEach(uid => notify(uid, req.user.id, `${req.user.name} (${p.name}): ${text}`, p.id));
  save(); res.json({ sent: to.length });
});
app.post('/api/projects/:pid/chat', (req, res) => {
  const p = project(req.params.pid, req.user.id);
  const text = str(req.body.text, 1000) || fail(400, 'Message is empty');
  p.chat = [...(p.chat || []), { user: req.user.name, text, at: Date.now() }].slice(-100);
  changed(p); res.json({});
});
app.post('/api/tasks/:id/copy', (req, res) => {
  const { t, p } = task(req.params.id, req.user.id);
  db.tasks.push({ ...structuredClone(t), id: id(), title: (t.title + ' (copy)').slice(0, 120), comments: [] });
  log(p, req.user, `duplicated "${t.title}"`); changed(p); res.json({});
});

// ---------- tasks and comments ----------
const STATUS = ['todo', 'doing', 'review', 'done'], PRIORITY = ['low', 'medium', 'high'];
app.post('/api/projects/:pid/tasks', (req, res) => {
  const p = project(req.params.pid, req.user.id);
  const title = str(req.body.title, 120) || fail(400, 'Task title is required');
  const t = { id: id(), pid: p.id, title, desc: '', status: STATUS.includes(req.body.status) ? req.body.status : 'todo',
    priority: 'medium', due: '', assignee: '', labels: [], checklist: [], comments: [] };
  db.tasks.push(t); log(p, req.user, `added "${title}"`); changed(p); res.json(t);
});
app.patch('/api/tasks/:id', (req, res) => {
  const { t, p } = task(req.params.id, req.user.id), b = req.body;
  if (str(b.title, 120)) t.title = str(b.title, 120);
  if ('desc' in b) t.desc = str(b.desc, 3000);
  if ('due' in b) t.due = str(b.due, 10);
  if (PRIORITY.includes(b.priority)) t.priority = b.priority;
  if (STATUS.includes(b.status) && b.status !== t.status) { t.status = b.status; log(p, req.user, `moved "${t.title}" to ${b.status}`); }
  if (Array.isArray(b.labels)) t.labels = b.labels.map(l => str(l, 20)).filter(Boolean).slice(0, 5);
  if (str(b.addItem)) t.checklist.push({ id: id(), text: str(b.addItem), done: false });
  if (b.toggleItem) { const c = t.checklist.find(x => x.id === b.toggleItem); if (c) c.done = !c.done; }
  if ('assignee' in b && b.assignee !== t.assignee && (!b.assignee || p.members.includes(b.assignee))) {
    t.assignee = b.assignee;
    notify(t.assignee, req.user.id, `${req.user.name} assigned you "${t.title}"`, p.id);
    log(p, req.user, `reassigned "${t.title}"`);
  }
  changed(p); res.json(t);
});
app.delete('/api/tasks/:id', (req, res) => {
  const { t, p } = task(req.params.id, req.user.id);
  db.tasks = db.tasks.filter(x => x !== t); log(p, req.user, `deleted "${t.title}"`); changed(p); res.json({});
});
app.post('/api/tasks/:id/comments', (req, res) => {
  const { t, p } = task(req.params.id, req.user.id);
  const text = str(req.body.text, 1000) || fail(400, 'Comment is empty');
  t.comments.push({ id: id(), user: req.user.name, text, at: Date.now() });
  const targets = new Set([t.assignee]);
  db.users.filter(u => p.members.includes(u.id) && text.toLowerCase().includes('@' + u.name.toLowerCase())).forEach(u => targets.add(u.id));
  targets.forEach(uid => notify(uid, req.user.id, `${req.user.name} commented on "${t.title}"`, p.id));
  changed(p); res.json({});
});
app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.status ? err.message : 'Server error' }));

// ---------- real time ----------
io.use((s, next) => { s.user = userFrom(s.handshake.auth.token); next(s.user ? undefined : new Error('unauthorized')); });
function presence(room) {
  const names = [...(io.sockets.adapter.rooms.get(room) || [])].map(i => io.sockets.sockets.get(i).user.name);
  io.to(room).emit('presence', [...new Set(names)]);
}
io.on('connection', s => {
  s.join('u:' + s.user.id);
  s.on('join', pid => {
    if (s.room) { s.leave(s.room); presence(s.room); s.room = null; }
    if (db.projects.some(p => p.id === pid && p.members.includes(s.user.id))) { s.room = 'p:' + pid; s.join(s.room); presence(s.room); }
  });
  s.on('typing', tid => s.room && s.to(s.room).emit('typing', { tid, name: s.user.name }));
  s.on('disconnect', () => s.room && presence(s.room));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`TaskFlow running at http://localhost:${PORT}`));
