const express = require('express');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const SUPER_ADMIN_NICK = process.env.SUPER_ADMIN_NICK || 'твой_ник';
const DB_FILE = path.join(__dirname, 'data.json');

app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

let db = { users: {}, friends: {}, chat: [], lobbies: {} };
if (fs.existsSync(DB_FILE)) {
  try { db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf-8')) }; } catch (e) {}
}
function saveDb() { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

// ---- Регистрация ----
app.post('/api/register', (req, res) => {
  const { nick, pass } = req.body || {};
  if (!nick || nick.length < 2) return res.status(400).json({ error: 'Ник минимум 2 символа' });
  if (!pass || pass.length < 3) return res.status(400).json({ error: 'Пароль минимум 3 символа' });
  if (db.users[nick]) return res.status(400).json({ error: 'Ник занят' });

  db.users[nick] = {
    nick, pass: bcrypt.hashSync(pass, 10),
    isAdmin: nick === SUPER_ADMIN_NICK,
    paws: 100, // стартовые лапки
    cases: { common: 1, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
    ownedHeroes: [],
    selectedHero: null,
    boosts: { dmg: 0, speed: 0 },
    friends: [],
    newYearWins: 0
  };
  saveDb();
  res.json({ ok: true, user: publicUser(db.users[nick]) });
});

// ---- Логин ----
app.post('/api/login', (req, res) => {
  const { nick, pass } = req.body || {};
  const user = db.users[nick];
  if (!user) return res.status(400).json({ error: 'Не найден' });
  if (!bcrypt.compareSync(pass, user.pass)) return res.status(400).json({ error: 'Неверный пароль' });
  res.json({ ok: true, user: publicUser(user) });
});

// ---- Прогресс ----
app.get('/api/user/:nick', (req, res) => {
  const user = db.users[req.params.nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  res.json({ user: publicUser(user) });
});

app.post('/api/save', (req, res) => {
  const { nick, paws, cases, ownedHeroes, selectedHero, boosts } = req.body || {};
  const user = db.users[nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  user.paws = paws ?? user.paws;
  user.cases = cases ?? user.cases;
  user.ownedHeroes = ownedHeroes ?? user.ownedHeroes;
  user.selectedHero = selectedHero ?? user.selectedHero;
  user.boosts = boosts ?? user.boosts;
  saveDb();
  res.json({ ok: true });
});

// ---- Друзья ----
app.post('/api/friends/add', (req, res) => {
  const { nick, friendNick } = req.body || {};
  const user = db.users[nick];
  const friend = db.users[friendNick];
  if (!user || !friend) return res.status(404).json({ error: 'Игрок не найден' });
  if (nick === friendNick) return res.status(400).json({ error: 'Нельзя добавить себя' });
  if (!user.friends.includes(friendNick)) user.friends.push(friendNick);
  if (!friend.friends.includes(nick)) friend.friends.push(nick);
  saveDb();
  res.json({ ok: true, friends: user.friends });
});

app.get('/api/friends/:nick', (req, res) => {
  const user = db.users[req.params.nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  res.json({ friends: user.friends || [] });
});

// ---- Чат (общий) ----
app.post('/api/chat/send', (req, res) => {
  const { nick, text } = req.body || {};
  if (!text || !nick) return res.status(400).json({ error: 'Пустое сообщение' });
  db.chat.push({ nick, text: text.slice(0, 200), time: Date.now() });
  if (db.chat.length > 100) db.chat.shift();
  saveDb();
  res.json({ ok: true });
});

app.get('/api/chat', (req, res) => {
  res.json({ chat: db.chat.slice(-50) });
});

// ---- Лобби ----
app.post('/api/lobby/create', (req, res) => {
  const { nick, mode } = req.body || {};
  if (!nick) return res.status(400).json({ error: 'Нет ника' });
  const id = Math.random().toString(36).slice(2, 7).toUpperCase();
  db.lobbies[id] = { id, host: nick, mode: mode || 'coop', players: [nick], created: Date.now() };
  saveDb();
  res.json({ ok: true, lobby: db.lobbies[id] });
});

app.post('/api/lobby/join', (req, res) => {
  const { nick, id } = req.body || {};
  const lobby = db.lobbies[id];
  if (!lobby) return res.status(404).json({ error: 'Лобби не найдено' });
  if (!lobby.players.includes(nick)) lobby.players.push(nick);
  saveDb();
  res.json({ ok: true, lobby });
});

app.get('/api/lobby/:id', (req, res) => {
  const lobby = db.lobbies[req.params.id];
  if (!lobby) return res.status(404).json({ error: 'Лобби не найдено' });
  res.json({ lobby });
});

// ---- Админ ----
app.post('/api/admin/setAdmin', (req, res) => {
  const { adminNick, targetNick, value } = req.body || {};
  const admin = db.users[adminNick];
  if (!admin?.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  if (targetNick === SUPER_ADMIN_NICK) return res.status(400).json({ error: 'Нельзя менять супер-админа' });
  const target = db.users[targetNick];
  if (!target) return res.status(404).json({ error: 'Игрок не найден' });
  target.isAdmin = !!value;
  saveDb();
  res.json({ ok: true });
});

app.post('/api/admin/givePaws', (req, res) => {
  const { adminNick, targetNick, amount } = req.body || {};
  const admin = db.users[adminNick];
  if (!admin?.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  const target = db.users[targetNick];
  if (!target) return res.status(404).json({ error: 'Игрок не найден' });
  target.paws += amount || 0;
  saveDb();
  res.json({ ok: true });
});

function publicUser(u) {
  return {
    nick: u.nick,
    isAdmin: !!u.isAdmin,
    paws: u.paws || 0,
    cases: u.cases || {},
    ownedHeroes: u.ownedHeroes || [],
    selectedHero: u.selectedHero || null,
    boosts: u.boosts || { dmg: 0, speed: 0 },
    friends: u.friends || [],
    newYearWins: u.newYearWins || 0
  };
}

app.listen(PORT, () => {
  console.log(`Сервер запущен: http://localhost:${PORT}`);
  console.log(`Супер-админ: ${SUPER_ADMIN_NICK}`);
});