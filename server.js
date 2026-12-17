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

// ============================================================
//  БАЗА
// ============================================================
let db = { users: {}, market: [], seasons: { current: 1 } };
if (fs.existsSync(DB_FILE)) {
  try {
    const loaded = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
    db = { ...db, ...loaded };
  } catch (e) {}
}
function saveDb() { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

// ============================================================
//  АНТИЧИТ (серверные лимиты)
// ============================================================
const lastSaveTime = {};
const MAX_PAWS_PER_SAVE = 500;      // максимум +500 лапок за 1 сохранение
const SAVE_COOLDOWN_MS = 1000;      // не чаще 1 раза в секунду

function canSave(nick) {
  const now = Date.now();
  if (lastSaveTime[nick] && now - lastSaveTime[nick] < SAVE_COOLDOWN_MS) return false;
  lastSaveTime[nick] = now;
  return true;
}

function validateHeroes(heroes) {
  if (!Array.isArray(heroes)) return [];
  return heroes.filter(h =>
    h && typeof h.rarity === 'string' && typeof h.index === 'number' &&
    h.index >= 0 && h.index < 2
  ).slice(0, 50);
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
    starterGiven: true,
    paws: 100,
    cones: 0,                        // 🎄 шишки (новая валюта)
    cases: { common: 1, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
    ownedHeroes: [],
    everOwned: [],                   // для коллекции (все когда-либо полученные)
    selectedHero: null,
    boosts: { dmg: 0, speed: 0 },
    friends: [],
    bp: { season: 1, freeClaimed: 0, paidClaimed: 0, paid: false },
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

// ---- Сохранение прогресса с античитом ----
app.post('/api/save', (req, res) => {
  const { nick, paws, cones, cases, ownedHeroes, everOwned, selectedHero, boosts, bp } = req.body || {};
  const user = db.users[nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });

  if (!canSave(nick)) return res.status(429).json({ error: 'Слишком часто' });

  // античит на лапки
  if (typeof paws === 'number') {
    const diff = paws - (user.paws || 0);
    if (diff > MAX_PAWS_PER_SAVE) {
      user.paws = (user.paws || 0) + MAX_PAWS_PER_SAVE; // обрезаем скачок
    } else if (paws >= 0) {
      user.paws = paws;
    }
  }
  if (typeof cones === 'number' && cones >= 0) user.cones = Math.min(cones, (user.cones || 0) + 50);
  if (cases && typeof cases === 'object') user.cases = cases;
  if (Array.isArray(ownedHeroes)) user.ownedHeroes = validateHeroes(ownedHeroes);
  if (Array.isArray(everOwned)) user.everOwned = validateHeroes(everOwned);
  if (selectedHero) user.selectedHero = selectedHero;
  if (boosts && typeof boosts === 'object') user.boosts = boosts;
  if (bp && typeof bp === 'object') user.bp = bp;

  saveDb();
  res.json({ ok: true, user: publicUser(user) });
});

// ============================================================
//  ДРУЗЬЯ И ЧАТ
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
//  РЫНОК (торговля героями)
// ============================================================
app.get('/api/market', (req, res) => {
  res.json({ lots: (db.market || []).slice(-50) });
});

app.post('/api/market/sell', (req, res) => {
  const { nick, hero, price } = req.body || {};
  const user = db.users[nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  if (!hero || !price || price < 1 || price > 10000) return res.status(400).json({ error: 'Некорректная цена' });

  // проверяем, что герой есть у игрока
  const key = `${hero.rarity}-${hero.index}`;
  const ownedKey = user.ownedHeroes.findIndex(h => `${h.rarity}-${h.index}` === key);
  if (ownedKey === -1) return res.status(400).json({ error: 'Герой не найден в инвентаре' });

  // удаляем героя из инвентаря
  user.ownedHeroes.splice(ownedKey, 1);
  if (!db.market) db.market = [];
  db.market.push({
    id: Math.random().toString(36).slice(2, 9).toUpperCase(),
    seller: nick,
    hero,
    price,
    createdAt: Date.now()
  });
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

  // продавцу — лапки
  const seller = db.users[lot.seller];
  if (seller) seller.paws += lot.price;

  db.market.splice(idx, 1);
  saveDb();
  res.json({ ok: true, user: publicUser(buyer) });
});

// ============================================================
//  ПРОФИЛЬ: ЛИДЕРБОРД И АДМИНЫ
// ============================================================
app.get('/api/leaderboard', (req, res) => {
  const list = Object.values(db.users)
    .map(u => ({ nick: u.nick, paws: u.paws || 0, isAdmin: !!u.isAdmin }))
    .sort((a, b) => b.paws - a.paws)
    .slice(0, 50);
  res.json({ leaders: list });
});

app.get('/api/admins', (req, res) => {
  const list = Object.values(db.users)
    .filter(u => u.isAdmin)
    .map(u => ({ nick: u.nick, paws: u.paws || 0 }));
  res.json({ admins: list });
});

// ============================================================
//  АДМИН: ВСЕ ИГРОКИ (только для супер-админа)
// ============================================================
app.get('/api/admin/allPlayers/:adminNick', (req, res) => {
  const admin = db.users[req.params.adminNick];
  if (!admin?.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  const list = Object.values(db.users).map(u => ({
    nick: u.nick, isAdmin: !!u.isAdmin, paws: u.paws || 0,
    cones: u.cones || 0, createdAt: u.createdAt || 0
  }));
  res.json({ players: list });
});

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

app.post('/api/admin/giveCones', (req, res) => {
  const { adminNick, targetNick, amount } = req.body || {};
  const admin = db.users[adminNick];
  if (!admin?.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  const target = db.users[targetNick];
  if (!target) return res.status(404).json({ error: 'Игрок не найден' });
  target.cones = (target.cones || 0) + (amount || 0);
  saveDb();
  res.json({ ok: true });
});

// ============================================================
//  БОЕВОЙ ПРОПУСК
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
  if (branch === 'paid') user.bp.paidClaimed = (user.bp.paidClaimed || 0) + 1;
  else user.bp.freeClaimed = (user.bp.freeClaimed || 0) + 1;
  saveDb();
  res.json({ ok: true, user: publicUser(user) });
});

function publicUser(u) {
  return {
    nick: u.nick,
    isAdmin: !!u.isAdmin,
    starterGiven: !!u.starterGiven,
    paws: u.paws || 0,
    cones: u.cones || 0,
    cases: u.cases || {},
    ownedHeroes: u.ownedHeroes || [],
    everOwned: u.everOwned || [],
    selectedHero: u.selectedHero || null,
    boosts: u.boosts || { dmg: 0, speed: 0 },
    friends: u.friends || [],
    bp: u.bp || { season: 1, freeClaimed: 0, paidClaimed: 0, paid: false }
  };
}

app.listen(PORT, () => {
  console.log(`Сервер запущен: http://localhost:${PORT}`);
  console.log(`Супер-админ: ${SUPER_ADMIN_NICK}`);
});