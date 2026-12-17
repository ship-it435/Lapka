const express = require('express');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const SUPER_ADMIN_NICK = process.env.SUPER_ADMIN_NICK || 'Burmaldez';
const DB_FILE = path.join(__dirname, 'data.json');

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
//  БАЗА
// ============================================================
let db = { users: {}, market: [], chat: [], devlog: [], customImages: {} };
if (fs.existsSync(DB_FILE)) {
  try { db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf-8')) }; } catch (e) {}
}
function saveDb() { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

// ============================================================
//  АНТИЧИТ
// ============================================================
const lastSaveTime = {};
const MAX_PAWS_PER_SAVE = 500;
const MAX_COINS_PER_SAVE = 500;
const MAX_CONES_PER_SAVE = 100;
const SAVE_COOLDOWN_MS = 800;

function canSave(nick) {
  const now = Date.now();
  if (lastSaveTime[nick] && now - lastSaveTime[nick] < SAVE_COOLDOWN_MS) return false;
  lastSaveTime[nick] = now;
  return true;
}
function clampDelta(cur, next, maxDelta) {
  if (typeof next !== 'number' || next < 0) return cur;
  const diff = next - cur;
  if (diff > maxDelta) return cur + maxDelta;
  return next;
}

// ============================================================
//  АККАУНТЫ
// ============================================================
app.post('/api/register', (req, res) => {
  const { nick, pass } = req.body || {};
  if (!nick || nick.length < 2) return res.status(400).json({ error: 'Ник минимум 2 символа' });
  if (!pass || pass.length < 3) return res.status(400).json({ error: 'Пароль минимум 3 символа' });
  if (db.users[nick]) return res.status(400).json({ error: 'Ник занят' });

  db.users[nick] = {
    nick,
    pass: bcrypt.hashSync(pass, 10),
    isAdmin: nick === SUPER_ADMIN_NICK,
    paws: 100,
    coins: 50,
    cones: 0,
    cases: { common: 1, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
    ownedHeroes: [],
    everOwned: [],
    selectedHero: null,
    heroUpgrades: {},       // "rarity-index": { dmg, speed, shield, ult }
    boosts: { dmg: 0, speed: 0 },
    friends: [],
    bp: {
      level: 1, xp: 0,
      freeClaimed: 0, paidClaimed: 0,
      paid: false,
      freeAllUnlocked: false, paidAllUnlocked: false
    },
    createdAt: Date.now()
  };
  saveDb();
  res.json({ ok: true, user: publicUser(db.users[nick]) });
});

app.post('/api/login', (req, res) => {
  const { nick, pass } = req.body || {};
  const user = db.users[nick];
  if (!user) return res.status(400).json({ error: 'Не найден' });
  if (!bcrypt.compareSync(pass, user.pass)) return res.status(400).json({ error: 'Неверный пароль' });
  res.json({ ok: true, user: publicUser(user) });
});

app.get('/api/user/:nick', (req, res) => {
  const user = db.users[req.params.nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  res.json({ user: publicUser(user) });
});

app.post('/api/save', (req, res) => {
  const body = req.body || {};
  const user = db.users[body.nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  if (!canSave(body.nick)) return res.status(429).json({ error: 'Слишком часто' });

  if (typeof body.paws === 'number') user.paws = clampDelta(user.paws || 0, body.paws, MAX_PAWS_PER_SAVE);
  if (typeof body.coins === 'number') user.coins = clampDelta(user.coins || 0, body.coins, MAX_COINS_PER_SAVE);
  if (typeof body.cones === 'number') user.cones = clampDelta(user.cones || 0, body.cones, MAX_CONES_PER_SAVE);
  if (body.cases && typeof body.cases === 'object') user.cases = body.cases;
  if (Array.isArray(body.ownedHeroes)) user.ownedHeroes = body.ownedHeroes.slice(0, 80);
  if (Array.isArray(body.everOwned)) user.everOwned = body.everOwned.slice(0, 120);
  if (body.selectedHero) user.selectedHero = body.selectedHero;
  if (body.heroUpgrades && typeof body.heroUpgrades === 'object') user.heroUpgrades = body.heroUpgrades;
  if (body.boosts && typeof body.boosts === 'object') user.boosts = body.boosts;
  if (body.bp && typeof body.bp === 'object') user.bp = body.bp;

  saveDb();
  res.json({ ok: true, user: publicUser(user) });
});

// ============================================================
//  ДРУЗЬЯ / ЧАТ
// ============================================================
app.post('/api/friends/add', (req, res) => {
  const { nick, friendNick } = req.body || {};
  const user = db.users[nick], friend = db.users[friendNick];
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

app.post('/api/chat/send', (req, res) => {
  const { nick, text } = req.body || {};
  if (!text || !nick) return res.status(400).json({ error: 'Пустое сообщение' });
  if (!db.chat) db.chat = [];
  db.chat.push({ nick, text: text.slice(0, 200), time: Date.now() });
  if (db.chat.length > 100) db.chat.shift();
  saveDb();
  res.json({ ok: true });
});
app.get('/api/chat', (req, res) => {
  res.json({ chat: (db.chat || []).slice(-50) });
});

// ============================================================
//  РЫНОК
// ============================================================
app.get('/api/market', (req, res) => {
  res.json({ lots: (db.market || []).slice(-50) });
});
app.post('/api/market/sell', (req, res) => {
  const { nick, hero, price } = req.body || {};
  const user = db.users[nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  if (!hero || !price || price < 1 || price > 10000) return res.status(400).json({ error: 'Некорректная цена' });
  const key = `${hero.rarity}-${hero.index}`;
  const ownedKey = user.ownedHeroes.findIndex(h => `${h.rarity}-${h.index}` === key);
  if (ownedKey === -1) return res.status(400).json({ error: 'Герой не найден' });
  user.ownedHeroes.splice(ownedKey, 1);
  if (!db.market) db.market = [];
  db.market.push({ id: Math.random().toString(36).slice(2, 9).toUpperCase(), seller: nick, hero, price, createdAt: Date.now() });
  saveDb();
  res.json({ ok: true });
});
app.post('/api/market/buy', (req, res) => {
  const { nick, lotId } = req.body || {};
  const buyer = db.users[nick];
  if (!buyer) return res.status(404).json({ error: 'Покупатель не найден' });
  const idx = (db.market || []).findIndex(l => l.id === lotId);
  if (idx === -1) return res.status(404).json({ error: 'Лот не найден' });
  const lot = db.market[idx];
  if (lot.seller === nick) return res.status(400).json({ error: 'Нельзя купить у себя' });
  if (buyer.paws < lot.price) return res.status(400).json({ error: 'Не хватает лапок' });
  buyer.paws -= lot.price;
  buyer.ownedHeroes.push(lot.hero);
  if (!buyer.everOwned) buyer.everOwned = [];
  buyer.everOwned.push(lot.hero);
  const seller = db.users[lot.seller];
  if (seller) seller.paws += lot.price;
  db.market.splice(idx, 1);
  saveDb();
  res.json({ ok: true, user: publicUser(buyer) });
});

// ============================================================
//  ЛИДЕРБОРД / АДМИНЫ / ВСЕ ИГРОКИ
// ============================================================
app.get('/api/leaderboard', (req, res) => {
  const list = Object.values(db.users)
    .map(u => ({ nick: u.nick, paws: u.paws || 0, isAdmin: !!u.isAdmin }))
    .sort((a, b) => b.paws - a.paws).slice(0, 50);
  res.json({ leaders: list });
});
app.get('/api/admins', (req, res) => {
  const list = Object.values(db.users).filter(u => u.isAdmin).map(u => ({ nick: u.nick, paws: u.paws || 0 }));
  res.json({ admins: list });
});
app.get('/api/admin/allPlayers/:adminNick', (req, res) => {
  const admin = db.users[req.params.adminNick];
  if (!admin?.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  const list = Object.values(db.users).map(u => ({
    nick: u.nick, isAdmin: !!u.isAdmin, paws: u.paws || 0, coins: u.coins || 0, cones: u.cones || 0, createdAt: u.createdAt || 0
  }));
  res.json({ players: list });
});

// ============================================================
//  АДМИН
// ============================================================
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
app.post('/api/admin/give', (req, res) => {
  const { adminNick, targetNick, paws, coins, cones } = req.body || {};
  const admin = db.users[adminNick];
  if (!admin?.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  const target = db.users[targetNick];
  if (!target) return res.status(404).json({ error: 'Игрок не найден' });
  if (paws) target.paws = (target.paws || 0) + paws;
  if (coins) target.coins = (target.coins || 0) + coins;
  if (cones) target.cones = (target.cones || 0) + cones;
  saveDb();
  res.json({ ok: true });
});

// ============================================================
//  БП
// ============================================================
app.post('/api/bp/buy', (req, res) => {
  const { nick } = req.body || {};
  const user = db.users[nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  if (user.bp?.paid) return res.status(400).json({ error: 'БП уже куплен' });
  if ((user.cones || 0) < 100) return res.status(400).json({ error: 'Нужно 100 шишек' });
  user.cones -= 100;
  user.bp = { ...(user.bp || {}), paid: true };
  saveDb();
  res.json({ ok: true, user: publicUser(user) });
});
app.post('/api/bp/claim', (req, res) => {
  const { nick, tier, branch } = req.body || {};
  const user = db.users[nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  if (branch === 'paid' && !user.bp?.paid) return res.status(400).json({ error: 'Платный БП не куплен' });
  if (branch === 'paid') user.bp.paidClaimed = Math.max(user.bp.paidClaimed || 0, tier);
  else user.bp.freeClaimed = Math.max(user.bp.freeClaimed || 0, tier);
  saveDb();
  res.json({ ok: true, user: publicUser(user) });
});

// ============================================================
//  ДЕВБЛОГ
// ============================================================
app.get('/api/devlog', (req, res) => {
  res.json({ devlog: db.devlog || [] });
});
app.post('/api/devlog/add', (req, res) => {
  const { adminNick, version, title, changes } = req.body || {};
  const admin = db.users[adminNick];
  if (!admin?.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  if (!db.devlog) db.devlog = [];
  db.devlog.unshift({ version, title, changes, date: Date.now(), author: adminNick });
  if (db.devlog.length > 50) db.devlog.pop();
  saveDb();
  res.json({ ok: true, devlog: db.devlog });
});

// ============================================================
//  КАСТОМНЫЕ ФОТКИ (админ загружает)
// ============================================================
app.get('/api/images', (req, res) => {
  res.json({ images: db.customImages || {} });
});
app.post('/api/images/save', (req, res) => {
  const { adminNick, key, dataUrl } = req.body || {};
  const admin = db.users[adminNick];
  if (!admin?.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  if (!key || !dataUrl || !dataUrl.startsWith('data:image/')) return res.status(400).json({ error: 'Некорректные данные' });
  if (!db.customImages) db.customImages = {};
  db.customImages[key] = dataUrl;
  saveDb();
  res.json({ ok: true });
});
app.post('/api/images/delete', (req, res) => {
  const { adminNick, key } = req.body || {};
  const admin = db.users[adminNick];
  if (!admin?.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  if (db.customImages && db.customImages[key]) {
    delete db.customImages[key];
    saveDb();
  }
  res.json({ ok: true });
});

// ============================================================
//  ПУБЛИЧНЫЙ ПРОФИЛЬ
// ============================================================
function publicUser(u) {
  return {
    nick: u.nick,
    isAdmin: !!u.isAdmin,
    paws: u.paws || 0,
    coins: u.coins || 0,
    cones: u.cones || 0,
    cases: u.cases || {},
    ownedHeroes: u.ownedHeroes || [],
    everOwned: u.everOwned || [],
    selectedHero: u.selectedHero || null,
    heroUpgrades: u.heroUpgrades || {},
    boosts: u.boosts || { dmg: 0, speed: 0 },
    friends: u.friends || [],
    bp: u.bp || { level: 1, xp: 0, freeClaimed: 0, paidClaimed: 0, paid: false, freeAllUnlocked: false, paidAllUnlocked: false }
  };
}

// начальный девблог
if (!db.devlog || db.devlog.length === 0) {
  db.devlog = [
    { version: '1.0', title: 'Запуск игры', changes: 'Первый запуск: регистрация, кейсы, бой, админ-панель', date: Date.now(), author: 'Система' },
    { version: '2.0', title: 'Большое обновление', changes: 'Новый бой (арена), монеты, способности, БП с опытом, девблог, загрузка фото, кнопка выхода в меню', date: Date.now(), author: 'Система' }
  ];
  saveDb();
}

app.listen(PORT, () => {
  console.log(`Сервер запущен: http://localhost:${PORT}`);
  console.log(`Супер-админ: ${SUPER_ADMIN_NICK}`);
});