const express = require('express');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const SUPER_ADMIN_NICK = process.env.SUPER_ADMIN_NICK || 'Burmaldez'; // ⚠️ ЗАМЕНИТЬ на свой ник
const DB_FILE = path.join(__dirname, 'data.json');

app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---- Простая БД в JSON ----
let db = { users: {} };
if (fs.existsSync(DB_FILE)) {
  try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8')); } catch (e) {}
}
function saveDb() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

// ---- API ----
app.post('/api/register', (req, res) => {
  const { nick, pass } = req.body || {};
  if (!nick || nick.length < 2) return res.status(400).json({ error: 'Ник минимум 2 символа' });
  if (!pass || pass.length < 3) return res.status(400).json({ error: 'Пароль минимум 3 символа' });
  if (db.users[nick]) return res.status(400).json({ error: 'Ник уже занят' });

  db.users[nick] = {
    nick,
    pass: bcrypt.hashSync(pass, 10),
    isAdmin: nick === SUPER_ADMIN_NICK,
    paws: 0,
    cases: { common: 1, epic: 0, legendary: 0, mythic: 0, mega: 0 },
    ownedHeroes: [],
    selectedHero: null
  };
  saveDb();
  res.json({ ok: true, user: publicUser(db.users[nick]) });
});

app.post('/api/login', (req, res) => {
  const { nick, pass } = req.body || {};
  const user = db.users[nick];
  if (!user) return res.status(400).json({ error: 'Пользователь не найден' });
  if (!bcrypt.compareSync(pass, user.pass)) return res.status(400).json({ error: 'Неверный пароль' });
  res.json({ ok: true, user: publicUser(user) });
});

app.get('/api/user/:nick', (req, res) => {
  const user = db.users[req.params.nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  res.json({ user: publicUser(user) });
});

app.post('/api/save', (req, res) => {
  const { nick, paws, cases, ownedHeroes, selectedHero } = req.body || {};
  const user = db.users[nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  user.paws = paws || 0;
  user.cases = cases || user.cases;
  user.ownedHeroes = ownedHeroes || [];
  user.selectedHero = selectedHero || null;
  saveDb();
  res.json({ ok: true });
});

app.post('/api/admin/setAdmin', (req, res) => {
  const { adminNick, targetNick, value } = req.body || {};
  const admin = db.users[adminNick];
  if (!admin || !admin.isAdmin) return res.status(403).json({ error: 'Нет прав' });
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
  if (!admin || !admin.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  const target = db.users[targetNick];
  if (!target) return res.status(404).json({ error: 'Игрок не найден' });
  target.paws = (target.paws || 0) + (amount || 0);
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
    selectedHero: u.selectedHero || null
  };
}

app.listen(PORT, () => {
  console.log(`Сервер запущен: http://localhost:${PORT}`);
  console.log(`Супер-админ: ${SUPER_ADMIN_NICK}`);
});