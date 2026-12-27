const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const COLS = { todo: 'To do', doing: 'In progress', review: 'In review', done: 'Done' };
let me, data, pid, openId, socket, online = [], search = '', mine = false, byDue = false, chatOpen = false, mode = 'login';
if (localStorage.dark) document.body.classList.add('dark');

async function api(url, method = 'GET', body) {
  const r = await fetch('/api' + url, { method, body: body && JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (localStorage.token || '') } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && me) logout();
    toast(j.error || 'Request failed'); throw new Error(j.error);
  }
  return j;
}
let timer;
function toast(t) { $('#toast').textContent = t; clearTimeout(timer); timer = setTimeout(() => $('#toast').textContent = '', 4000); }
function logout() { delete localStorage.token; location.reload(); }

function authView() {
  const reg = mode === 'register';
  $('#root').innerHTML = `<div class="auth"><form id="auth"><h1>TaskFlow</h1><small>Plan together, finish together.</small>
    ${reg ? '<input name="name" placeholder="Your name" required>' : ''}
    <input name="email" type="email" placeholder="Email" required>
    <input name="password" type="password" placeholder="Password (6+ characters)" minlength="6" required>
    <button class="primary">${reg ? 'Create account' : 'Sign in'}</button>
    <button type="button" id="swap">${reg ? 'I have an account' : 'Create a new account'}</button></form></div>`;
  $('#swap').onclick = () => { mode = reg ? 'login' : 'register'; authView(); };
  $('#auth').onsubmit = async e => {
    e.preventDefault();
    localStorage.token = (await api('/' + mode, 'POST', Object.fromEntries(new FormData(e.target)))).token;
    start();
  };
}

async function start() {
  if (!localStorage.token) return authView();
  me = await api('/me');
  socket = io({ auth: { token: localStorage.token } });
  socket.on('connect', () => { if (pid) { socket.emit('join', pid); load(); } });
  socket.on('refresh', p => p === pid && load());
  socket.on('notify', async t => {
    toast(t);
    if (window.Notification?.permission === 'granted') new Notification('TaskFlow', { body: t });
    me = await api('/me'); render();
  });
  socket.on('presence', n => { online = n; const el = $('#online'); if (el) el.textContent = 'Online: ' + n.join(', '); });
  socket.on('typing', ({ tid, name }) => {
    const el = $('#typing'); if (tid !== openId || !el) return;
    el.textContent = name + ' is typing…'; setTimeout(() => el.textContent = '', 1500);
  });
  open(me.projects[0]?.id);
}
async function open(id) { pid = id; data = null; online = []; socket.emit('join', id); await load(); }
async function load() {
  me = await api('/me');
  if (!me.projects.some(p => p.id === pid)) pid = me.projects[0]?.id;
  data = pid ? await api('/projects/' + pid) : null;
  render();
  if ($('#modal').open) chatOpen ? renderChat() : renderTask();
}

const nameOf = id => data.members.find(m => m.id === id)?.name || '';
const late = t => t.due && t.status !== 'done' && t.due < new Date().toLocaleDateString('en-CA');
function card(t) {
  const done = t.checklist.filter(c => c.done).length;
  return `<button class="card" draggable="true" data-task="${t.id}">
    <span class="tag ${t.priority}">${t.priority}</span>${t.labels.map(l => `<span class="tag">${esc(l)}</span>`).join('')}
    <div><b>${esc(t.title)}</b></div>
    <small class="${late(t) ? 'late' : ''}">${t.due ? '📅 ' + t.due : ''} ${t.checklist.length ? `☑ ${done}/${t.checklist.length}` : ''}
    💬 ${t.comments.length} ${esc(nameOf(t.assignee))}</small></button>`;
}
function board() {
  const list = data.tasks.filter(t => (!mine || t.assignee === me.user.id) && (t.title + t.labels.join(' ')).toLowerCase().includes(search));
  if (byDue) list.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  $('#board').innerHTML = Object.entries(COLS).map(([k, v]) => {
    const items = list.filter(t => t.status === k);
    return `<section class="col" data-col="${k}" style="--c:var(--${k})"><h3>${v} (${items.length})</h3>${items.map(card).join('')}
      <button class="add" data-add="${k}">+ Add task</button></section>`;
  }).join('');
}
const dueCount = () => data.tasks.filter(t => t.assignee === me.user.id && t.status !== 'done' && t.due && t.due <= new Date().toLocaleDateString('en-CA')).length;
function renderChat() {
  const draft = $('#chat')?.value || '';
  show('<h2>Team chat</h2>' + ((data.project.chat || []).map(c => `<div class="msg"><b>${esc(c.user)}</b> <small>${new Date(c.at).toLocaleString()}</small><br>${esc(c.text)}</div>`).join('') || '<p>No messages yet.</p>') + '<input id="chat" placeholder="Message the team and press Enter">');
  $('#chat').value = draft; $('#chat').focus();
}
function render() {
  const focused = document.activeElement?.id === 'search';
  const unread = me.notes.filter(n => !n.read).length;
  const pct = data?.tasks.length ? Math.round(100 * data.tasks.filter(t => t.status === 'done').length / data.tasks.length) : 0;
  $('#root').innerHTML = `<div class="app"><aside><h2>TaskFlow</h2>
    ${me.projects.map(p => `<button class="${p.id === pid ? 'on' : ''}" data-project="${p.id}">${esc(p.name)}</button>`).join('')}
    <button data-act="newProject">+ New project</button><hr style="width:100%;opacity:.3">
    <button data-act="notes">🔔 Notifications (${unread})</button><button data-act="dark">🌓 Theme</button>
    <button data-act="logout">Sign out ${esc(me.user.name)}</button></aside><main>
    ${!data ? '<h2>No projects yet</h2><p>Create a project to start adding tasks.</p><button class="primary" data-act="newProject">Create project</button>' : `
    <div class="bar"><h2>${esc(data.project.name)}</h2><input id="search" placeholder="Search tasks or labels" value="${esc(search)}">
    <button data-act="mine" class="${mine ? 'primary' : ''}">My tasks</button><button data-act="invite">Invite member</button>
    <button class="primary" data-act="compose">📣 Send notification</button><button data-act="chat">💬 Team chat</button>
    <button data-act="sort" class="${byDue ? 'primary' : ''}">Sort by due date</button><button data-act="csv">Export CSV</button><button data-act="activity">Activity</button>${data.project.owner === me.user.id ? '<button data-act="remove">Delete project</button>' : ''}</div>
    <div class="progress"><i style="width:${pct}%"></i></div>
    <p><small>${pct}% complete. Team: ${data.members.map(m => esc(m.name)).join(', ')}. <span id="online">Online: ${esc(online.join(', '))}</span></small></p>
    ${dueCount() ? `<p class="late">⏰ ${dueCount()} of your tasks are due today or overdue.</p>` : ''}<div class="board" id="board"></div>`}</main></div>`;
  if (data) board();
  if (focused) { const s = $('#search'); s?.focus(); s?.setSelectionRange(search.length, search.length); }
}

function show(html) { const m = $('#modal'); m.innerHTML = html + '<p><button data-act="close">Close</button></p>'; if (!m.open) m.showModal(); }
function renderTask() {
  const t = data?.tasks.find(x => x.id === openId);
  if (!openId) return;
  if (!t) return $('#modal').close();
  const a = document.activeElement, keep = a?.closest('#modal') && a.id ? { id: a.id, v: a.value } : null;
  const draft = $('#comment')?.value || '';
  const opts = (list, sel) => list.map(([v, l]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');
  show(`<input id="title" data-field="title" value="${esc(t.title)}" aria-label="Title">
    <div class="grid">
    <label>Status<select id="status" data-field="status">${opts(Object.entries(COLS), t.status)}</select></label>
    <label>Assignee<select id="assignee" data-field="assignee">${opts([['', 'Unassigned'], ...data.members.map(m => [m.id, m.name])], t.assignee)}</select></label>
    <label>Priority<select id="priority" data-field="priority">${opts([['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], t.priority)}</select></label>
    <label>Due date<input id="due" type="date" data-field="due" value="${esc(t.due)}"></label></div>
    <input id="labels" data-field="labels" placeholder="Labels, separated by commas" value="${esc(t.labels.join(', '))}">
    <p><textarea id="desc" data-field="desc" rows="3" placeholder="Description">${esc(t.desc)}</textarea></p>
    <h3>Checklist</h3>${t.checklist.map(c => `<div><label><input type="checkbox" data-check="${c.id}" ${c.done ? 'checked' : ''}> ${esc(c.text)}</label></div>`).join('')}
    <input id="item" placeholder="Add an item and press Enter">
    <h3>Comments</h3>${t.comments.map(c => `<div class="msg"><b>${esc(c.user)}</b> <small>${new Date(c.at).toLocaleString()}</small><br>${esc(c.text)}</div>`).join('')}
    <small id="typing"></small><input id="comment" placeholder="Write a comment, use @name to mention. Press Enter">
    <p><button data-act="copyTask">Duplicate task</button> <button data-act="deleteTask">Delete task</button></p>`);
  $('#comment').value = draft;
  if (keep) { const el = document.getElementById(keep.id); if (el) { el.value = keep.v; el.focus(); } }
}

const actions = {
  async newProject() { const name = prompt('Project name'); if (name) { const p = await api('/projects', 'POST', { name }); open(p.id); } },
  async invite() { const email = prompt('Email of a registered teammate'); if (email) { await api(`/projects/${pid}/members`, 'POST', { email }); toast('Member added'); } },
  async remove() { if (confirm('Delete this project and all its tasks?')) { await api('/projects/' + pid, 'DELETE'); load(); } },
  async notes() {
    window.Notification?.requestPermission();
    openId = null;
    show('<h2>Notifications</h2>' + (me.notes.map(n => `<div class="msg" data-project="${n.pid}" style="cursor:pointer">${n.read ? esc(n.text) : `<b>${esc(n.text)}</b>`}<br><small>${new Date(n.at).toLocaleString()}</small></div>`).join('') || '<p>Nothing yet.</p>'));
    await api('/notes/read', 'POST'); me = await api('/me'); render();
  },
  activity() { openId = null; show('<h2>Activity</h2>' + data.project.activity.map(a => `<div class="msg">${esc(a.text)}<br><small>${new Date(a.at).toLocaleString()}</small></div>`).join('')); },
  compose() {
    openId = null;
    show(`<h2>Send notification</h2><label>To<select id="to"><option value="">Everyone in this project</option>${data.members.filter(m => m.id !== me.user.id).map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></label>
      <p><textarea id="note" rows="3" maxlength="300" placeholder="Your message"></textarea></p><button class="primary" data-act="send">Send notification</button>`);
  },
  async send() {
    const r = await api(`/projects/${pid}/notify`, 'POST', { to: $('#to').value, text: $('#note').value });
    $('#modal').close(); toast(`Notification sent to ${r.sent} member(s)`);
  },
  chat() { openId = null; chatOpen = true; renderChat(); },
  sort() { byDue = !byDue; render(); },
  async copyTask() { await api(`/tasks/${openId}/copy`, 'POST'); $('#modal').close(); },
  csv() {
    const cell = v => '"' + String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"';
    const rows = [['Title', 'Status', 'Priority', 'Assignee', 'Due'], ...data.tasks.map(t => [t.title, COLS[t.status], t.priority, nameOf(t.assignee), t.due])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = 'tasks.csv'; a.click();
  },
  mine() { mine = !mine; render(); },
  dark() { localStorage.dark = document.body.classList.toggle('dark') ? '1' : ''; },
  close() { $('#modal').close(); },
  async deleteTask() { if (confirm('Delete this task?')) await api('/tasks/' + openId, 'DELETE'); },
  logout
};
const patch = body => api('/tasks/' + openId, 'PATCH', body);

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act],[data-project],[data-task],[data-add]');
  if (!el) return;
  const d = el.dataset;
  if (d.act) actions[d.act]();
  else if (d.project) { if ($('#modal').open) $('#modal').close(); open(d.project); }
  else if (d.task) { openId = d.task; $('#modal').innerHTML = ''; renderTask(); }
  else { const title = prompt('Task title'); if (title) await api(`/projects/${pid}/tasks`, 'POST', { title, status: d.add }); }
});
document.addEventListener('change', e => {
  const { field, check } = e.target.dataset;
  if (field) patch({ [field]: field === 'labels' ? e.target.value.split(',') : e.target.value });
  if (check) patch({ toggleItem: check });
});
document.addEventListener('input', e => {
  if (e.target.id === 'search') { search = e.target.value.toLowerCase(); board(); }
  if (e.target.id === 'comment') socket.emit('typing', openId);
});
document.addEventListener('keydown', async e => {
  const el = e.target, v = el.value?.trim();
  if (e.key !== 'Enter' || e.isComposing || !v || !['item', 'comment', 'chat'].includes(el.id)) return;
  el.value = '';
  if (el.id === 'chat') await api(`/projects/${pid}/chat`, 'POST', { text: v });
  else if (el.id === 'item') await patch({ addItem: v });
  else await api(`/tasks/${openId}/comments`, 'POST', { text: v });
});
let dragged;
document.addEventListener('dragstart', e => { dragged = e.target.dataset?.task; if (dragged) e.dataTransfer.setData('text', dragged); });
document.addEventListener('dragover', e => { const c = e.target.closest('[data-col]'); if (c && dragged) { e.preventDefault(); c.classList.add('over'); } });
document.addEventListener('dragleave', e => e.target.closest?.('[data-col]')?.classList.remove('over'));
document.addEventListener('drop', e => {
  const c = e.target.closest('[data-col]');
  if (c && dragged) { e.preventDefault(); api('/tasks/' + dragged, 'PATCH', { status: c.dataset.col }); dragged = null; }
});
$('#modal').addEventListener('close', () => { openId = null; chatOpen = false; $('#modal').innerHTML = ''; });
start();
