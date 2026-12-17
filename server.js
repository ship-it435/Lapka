const express = require('express');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const SUPER_ADMIN_NICK = 'Burmaldez';
const DB_FILE = path.join(__dirname, 'data.json');

app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
//  БАЗА (сохраняется в data.json — переживает рестарт)
// ============================================================
let db = {
  users: {},
  market: [],          // лоты аукциона
  notifications: {},   // { nick: [ {text, time, read} ] }
  chat: [],
  devlog: [],
  seasons: [],
  customImages: {},
  world: {
    multiplierPaws: 1, multiplierCoins: 1, multiplierXp: 1,
    eventActive: false, announcement: '', currentSeason: 1
  },
  adminLog: []
};

if (fs.existsSync(DB_FILE)) {
  try {
    const loaded = JSON.parse(fs.readFileSync(DB_FILE, 'utf-8'));
    db = {
      ...db, ...loaded,
      world: { ...db.world, ...(loaded.world || {}) }
    };
  } catch (e) { console.warn('DB load error', e); }
}

function saveDb() {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
  } catch (e) { console.error('DB save error', e); }
}

// ============================================================
//  АНТИЧИТ
// ============================================================
const lastSaveTime = {};
const SAVE_COOLDOWN_MS = 600;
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
function logAdmin(adminNick, action, target, details) {
  if (!db.adminLog) db.adminLog = [];
  db.adminLog.unshift({ time: Date.now(), admin: adminNick, action, target, details: details || '' });
  if (db.adminLog.length > 300) db.adminLog.pop();
}
function notify(nick, text) {
  if (!db.notifications) db.notifications = {};
  if (!db.notifications[nick]) db.notifications[nick] = [];
  db.notifications[nick].unshift({ text, time: Date.now(), read: false });
  if (db.notifications[nick].length > 30) db.notifications[nick].pop();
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
    nick, pass: bcrypt.hashSync(pass, 10),
    isAdmin: nick === SUPER_ADMIN_NICK,
    isBanned: false,
    paws: 100, coins: 50, cones: 0,
    cases: { common: 1, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
    ownedHeroes: [], everOwned: [], selectedHero: null,
    heroUpgrades: {}, boosts: { dmg: 0, speed: 0 },
    friends: [],
    bp: { level: 1, xp: 0, freeClaimed: 0, paidClaimed: 0, paid: false, freeAllUnlocked: false, paidAllUnlocked: false },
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
  if (user.isBanned) return res.status(403).json({ error: 'Аккаунт забанен' });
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
  if (user.isBanned) return res.status(403).json({ error: 'Аккаунт забанен' });
  if (!canSave(body.nick)) return res.status(429).json({ error: 'Слишком часто' });

  if (typeof body.paws === 'number') user.paws = clampDelta(user.paws || 0, body.paws, 2000);
  if (typeof body.coins === 'number') user.coins = clampDelta(user.coins || 0, body.coins, 2000);
  if (typeof body.cones === 'number') user.cones = clampDelta(user.cones || 0, body.cones, 200);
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
//  УВЕДОМЛЕНИЯ
// ============================================================
app.get('/api/notifications/:nick', (req, res) => {
  const list = (db.notifications?.[req.params.nick] || []);
  res.json({ notifications: list });
});
app.post('/api/notifications/read', (req, res) => {
  const { nick } = req.body || {};
  if (db.notifications?.[nick]) {
    db.notifications[nick].forEach(n => n.read = true);
    saveDb();
  }
  res.json({ ok: true });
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
  if (db.users[nick]?.isBanned) return res.status(403).json({ error: 'Ты в бане' });
  db.chat.push({ nick, text: text.slice(0, 200), time: Date.now() });
  if (db.chat.length > 100) db.chat.shift();
  saveDb();
  res.json({ ok: true });
});
app.get('/api/chat', (req, res) => res.json({ chat: db.chat.slice(-50) }));

// ============================================================
//  РЫНОК (аукцион как в Standoff 2)
//  startPrice — стартовая цена
//  maxPrice   — максимальная (заказ)
//  commission — 5%
//  bidder/bid — текущая ставка
// ============================================================
const MARKET_COMMISSION = 0.05;

app.get('/api/market', (req, res) => {
  const lots = (db.market || []).map(lot => ({
    id: lot.id,
    seller: lot.seller,
    hero: lot.hero,
    startPrice: lot.startPrice,
    maxPrice: lot.maxPrice,
    bid: lot.bid || 0,
    bidder: lot.bidder || null,
    commission: Math.ceil((lot.bid || lot.startPrice) * MARKET_COMMISSION),
    createdAt: lot.createdAt
  }));
  res.json({ lots });
});

app.post('/api/market/sell', (req, res) => {
  const { nick, hero, startPrice, maxPrice } = req.body || {};
  const user = db.users[nick];
  if (!user) return res.status(404).json({ error: 'Не найден' });
  if (!hero) return res.status(400).json({ error: 'Нет героя' });
  const sPrice = Math.max(1, Math.floor(startPrice || 1));
  const mPrice = Math.max(sPrice, Math.floor(maxPrice || sPrice));
  if (sPrice > 100000) return res.status(400).json({ error: 'Слишком большая цена' });

  const key = `${hero.rarity}-${hero.index}`;
  const ownedIdx = user.ownedHeroes.findIndex(h => `${h.rarity}-${h.index}` === key);
  if (ownedIdx === -1) return res.status(400).json({ error: 'Герой не найден' });

  // Эксклюзивы — только за большую цену
  if (hero.rarity === 'exclusive' && sPrice < 5000) {
    return res.status(400).json({ error: 'Эксклюзив продаётся только от 5000 🐾' });
  }

  user.ownedHeroes.splice(ownedIdx, 1);
  db.market.push({
    id: Math.random().toString(36).slice(2, 9).toUpperCase(),
    seller: nick, hero, startPrice: sPrice, maxPrice: mPrice,
    bid: 0, bidder: null, createdAt: Date.now()
  });
  saveDb();
  res.json({ ok: true });
});

app.post('/api/market/bid', (req, res) => {
  const { nick, lotId, amount } = req.body || {};
  const buyer = db.users[nick];
  if (!buyer) return res.status(404).json({ error: 'Покупатель не найден' });
  if (buyer.isBanned) return res.status(403).json({ error: 'Ты в бане' });
  const idx = (db.market || []).findIndex(l => l.id === lotId);
  if (idx === -1) return res.status(404).json({ error: 'Лот не найден' });
  const lot = db.market[idx];
  if (lot.seller === nick) return res.status(400).json({ error: 'Нельзя ставить на свой лот' });

  const bidAmt = Math.floor(amount || 0);
  const minBid = (lot.bid || 0) > 0 ? lot.bid + Math.max(1, Math.ceil(lot.bid * 0.05)) : lot.startPrice;
  if (bidAmt < minBid) return res.status(400).json({ error: `Ставка минимум ${minBid} 🐾` });
  if (bidAmt > lot.maxPrice) return res.status(400).json({ error: `Максимум ${lot.maxPrice} 🐾` });
  if (buyer.paws < bidAmt) return res.status(400).json({ error: 'Не хватает лапок' });

  // вернуть старую ставку предыдущему
  if (lot.bidder && lot.bid > 0) {
    const prev = db.users[lot.bidder];
    if (prev) {
      prev.paws += lot.bid;
      notify(lot.bidder, `Твою ставку ${lot.bid} 🐾 перебили на лоте ${lot.hero.rarity}`);
    }
  }

  buyer.paws -= bidAmt;
  lot.bid = bidAmt;
  lot.bidder = nick;

  // Если ставка достигла maxPrice — лот закрывается
  if (bidAmt >= lot.maxPrice) {
    // комиссия
    const comm = Math.ceil(bidAmt * MARKET_COMMISSION);
    const seller = db.users[lot.seller];
    if (seller) seller.paws += (bidAmt - comm);
    buyer.ownedHeroes.push(lot.hero);
    if (!buyer.everOwned) buyer.everOwned = [];
    buyer.everOwned.push(lot.hero);
    notify(lot.seller, `Твой лот ${lot.hero.rarity} продан за ${bidAmt} 🐾 (комиссия ${comm})`);
    notify(nick, `Ты купил ${lot.hero.rarity} за ${bidAmt} 🐾`);
    db.market.splice(idx, 1);
  } else {
    notify(lot.seller, `Новая ставка ${bidAmt} 🐾 на твой лот`);
  }

  saveDb();
  res.json({ ok: true, user: publicUser(buyer), lot });
});

app.post('/api/market/buyout', (req, res) => {
  const { nick, lotId } = req.body || {};
  const buyer = db.users[nick];
  if (!buyer) return res.status(404).json({ error: 'Покупатель не найден' });
  const idx = (db.market || []).findIndex(l => l.id === lotId);
  if (idx === -1) return res.status(404).json({ error: 'Лот не найден' });
  const lot = db.market[idx];
  if (lot.seller === nick) return res.status(400).json({ error: 'Нельзя купить у себя' });

  const price = lot.maxPrice;
  if (buyer.paws < price) return res.status(400).json({ error: 'Не хватает лапок' });

  // вернуть ставку предыдущему
  if (lot.bidder && lot.bid > 0) {
    const prev = db.users[lot.bidder];
    if (prev) prev.paws += lot.bid;
  }

  const comm = Math.ceil(price * MARKET_COMMISSION);
  const seller = db.users[lot.seller];
  if (seller) seller.paws += (price - comm);
  buyer.paws -= price;
  buyer.ownedHeroes.push(lot.hero);
  if (!buyer.everOwned) buyer.everOwned = [];
  buyer.everOwned.push(lot.hero);
  notify(lot.seller, `Твой лот ${lot.hero.rarity} выкуплен за ${price} 🐾 (комиссия ${comm})`);
  notify(nick, `Ты выкупил ${lot.hero.rarity} за ${price} 🐾`);

  db.market.splice(idx, 1);
  saveDb();
  res.json({ ok: true, user: publicUser(buyer) });
});

// ============================================================
//  ЛИДЕРБОРД / АДМИНЫ / МИР
// ============================================================
app.get('/api/leaderboard', (req, res) => {
  const list = Object.values(db.users).map(u => ({ nick: u.nick, paws: u.paws || 0, isAdmin: !!u.isAdmin }))
    .sort((a, b) => b.paws - a.paws).slice(0, 50);
  res.json({ leaders: list });
});
app.get('/api/admins', (req, res) => {
  const list = Object.values(db.users).filter(u => u.isAdmin).map(u => ({ nick: u.nick, paws: u.paws || 0 }));
  res.json({ admins: list });
});
app.get('/api/world', (req, res) => res.json({ world: db.world }));

// ============================================================
//  СЕЗОНЫ
// ============================================================
app.get('/api/seasons', (req, res) => res.json({ seasons: db.seasons || [], current: db.world.currentSeason || 1 }));
app.post('/api/seasons/add', (req, res) => {
  const { adminNick, number, name } = req.body || {};
  if (!db.users[adminNick]?.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  if (!number || !name) return res.status(400).json({ error: 'Нужны номер и название' });
  if (!db.seasons) db.seasons = [];
  db.seasons.push({ number, name, createdAt: Date.now(), author: adminNick });
  saveDb();
  res.json({ ok: true, seasons: db.seasons });
});
app.post('/api/seasons/setCurrent', (req, res) => {
  const { adminNick, number } = req.body || {};
  if (!db.users[adminNick]?.isAdmin) return res.status(403).json({ error: 'Нет прав' });
  db.world.currentSeason = number;
  saveDb();
  res.json({ ok: true });
});

// ============================================================
//  АДМИН
// ============================================================
function isAdmin(nick) { return db.users[nick]?.isAdmin; }

app.get('/api/admin/allPlayers/:adminNick', (req, res) => {
  if (!isAdmin(req.params.adminNick)) return res.status(403).json({ error: 'Нет прав' });
  const list = Object.values(db.users).map(u => ({
    nick: u.nick, isAdmin: !!u.isAdmin, isBanned: !!u.isBanned,
    paws: u.paws || 0, coins: u.coins || 0, cones: u.cones || 0,
    bpLevel: u.bp?.level || 1, heroes: (u.ownedHeroes || []).length,
    createdAt: u.createdAt || 0
  }));
  res.json({ players: list });
});

app.get('/api/admin/player/:adminNick/:targetNick', (req, res) => {
  if (!isAdmin(req.params.adminNick)) return res.status(403).json({ error: 'Нет прав' });
  const target = db.users[req.params.targetNick];
  if (!target) return res.status(404).json({ error: 'Игрок не найден' });
  res.json({ user: publicUser(target) });
});

app.post('/api/admin/setAdmin', (req, res) => {
  const { adminNick, targetNick, value } = req.body || {};
  if (!isAdmin(adminNick)) return res.status(403).json({ error: 'Нет прав' });
  if (targetNick === SUPER_ADMIN_NICK && !value) return res.status(400).json({ error: 'Нельзя снять супер-админа' });
  const target = db.users[targetNick];
  if (!target) return res.status(404).json({ error: 'Игрок не найден' });
  target.isAdmin = !!value;
  logAdmin(adminNick, value ? 'GRANT_ADMIN' : 'REVOKE_ADMIN', targetNick, '');
  saveDb();
  res.json({ ok: true });
});

app.post('/api/admin/ban', (req, res) => {
  const { adminNick, targetNick, value } = req.body || {};
  if (!isAdmin(adminNick)) return res.status(403).json({ error: 'Нет прав' });
  if (targetNick === SUPER_ADMIN_NICK) return res.status(400).json({ error: 'Нельзя забанить супер-админа' });
  const target = db.users[targetNick];
  if (!target) return res.status(404).json({ error: 'Игрок не найден' });
  target.isBanned = !!value;
  logAdmin(adminNick, value ? 'BAN' : 'UNBAN', targetNick, '');
  saveDb();
  res.json({ ok: true });
});

app.post('/api/admin/deletePlayer', (req, res) => {
  const { adminNick, targetNick } = req.body || {};
  if (!isAdmin(adminNick)) return res.status(403).json({ error: 'Нет прав' });
  if (targetNick === SUPER_ADMIN_NICK) return res.status(400).json({ error: 'Нельзя удалить супер-админа' });
  if (!db.users[targetNick]) return res.status(404).json({ error: 'Игрок не найден' });
  delete db.users[targetNick];
  logAdmin(adminNick, 'DELETE_PLAYER', targetNick, '');
  saveDb();
  res.json({ ok: true });
});

app.post('/api/admin/resetProgress', (req, res) => {
  const { adminNick, targetNick } = req.body || {};
  if (!isAdmin(adminNick)) return res.status(403).json({ error: 'Нет прав' });
  const target = db.users[targetNick || adminNick];
  if (!target) return res.status(404).json({ error: 'Игрок не найден' });
  target.paws = 100; target.coins = 50; target.cones = 0;
  target.cases = { common: 1, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 };
  target.ownedHeroes = []; target.everOwned = []; target.selectedHero = null;
  target.heroUpgrades = {}; target.boosts = { dmg: 0, speed: 0 };
  target.bp = { level: 1, xp: 0, freeClaimed: 0, paidClaimed: 0, paid: false, freeAllUnlocked: false, paidAllUnlocked: false };
  logAdmin(adminNick, 'RESET_PROGRESS', target.nick, '');
  saveDb();
  res.json({ ok: true, user: publicUser(target) });
});

app.post('/api/admin/give', (req, res) => {
  const { adminNick, targetNick, paws, coins, cones, bpLevel } = req.body || {};
  if (!isAdmin(adminNick)) return res.status(403).json({ error: 'Нет прав' });
  const target = db.users[targetNick];
  if (!target) return res.status(404).json({ error: 'Игрок не найден' });
  if (paws) target.paws = (target.paws || 0) + paws;
  if (coins) target.coins = (target.coins || 0) + coins;
  if (cones) target.cones = (target.cones || 0) + cones;
  if (bpLevel && target.bp) target.bp.level = Math.min(30, Math.max(1, bpLevel));
  logAdmin(adminNick, 'GIVE', targetNick, `paws=${paws||0} coins=${coins||0} cones=${cones||0} bp=${bpLevel||0}`);
  saveDb();
  res.json({ ok: true, user: publicUser(target) });
});

app.post('/api/admin/giveHero', (req, res) => {
  const { adminNick, targetNick, rarity, index } = req.body || {};
  if (!isAdmin(adminNick)) return res.status(403).json({ error: 'Нет прав' });
  const target = db.users[targetNick];
  if (!target) return res.status(404).json({ error: 'Игрок не найден' });
  const key = `${rarity}-${index}`;
  if (!target.ownedHeroes.some(h => `${h.rarity}-${h.index}` === key)) target.ownedHeroes.push({ rarity, index });
  if (!target.everOwned.some(h => `${h.rarity}-${h.index}` === key)) target.everOwned.push({ rarity, index });
  logAdmin(adminNick, 'GIVE_HERO', targetNick, `${rarity}-${index}`);
  saveDb();
  res.json({ ok: true, user: publicUser(target) });
});

app.post('/api/admin/world', (req, res) => {
  const { adminNick, multiplierPaws, multiplierCoins, multiplierXp, eventActive, announcement } = req.body || {};
  if (!isAdmin(adminNick)) return res.status(403).json({ error: 'Нет прав' });
  if (typeof multiplierPaws === 'number') db.world.multiplierPaws = Math.max(0.1, Math.min(10, multiplierPaws));
  if (typeof multiplierCoins === 'number') db.world.multiplierCoins = Math.max(0.1, Math.min(10, multiplierCoins));
  if (typeof multiplierXp === 'number') db.world.multiplierXp = Math.max(0.1, Math.min(10, multiplierXp));
  if (typeof eventActive === 'boolean') db.world.eventActive = eventActive;
  if (typeof announcement === 'string') db.world.announcement = announcement.slice(0, 300);
  logAdmin(adminNick, 'WORLD_UPDATE', '', JSON.stringify(db.world));
  saveDb();
  res.json({ ok: true, world: db.world });
});

app.post('/api/admin/clearMarket', (req, res) => {
  const { adminNick } = req.body || {};
  if (!isAdmin(adminNick)) return res.status(403).json({ error: 'Нет прав' });
  db.market = [];
  logAdmin(adminNick, 'CLEAR_MARKET', '', '');
  saveDb();
  res.json({ ok: true });
});

app.get('/api/admin/log/:adminNick', (req, res) => {
  if (!isAdmin(req.params.adminNick)) return res.status(403).json({ error: 'Нет прав' });
  res.json({ log: (db.adminLog || []).slice(0, 100) });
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
//  ДЕВБЛОГ / КАРТИНКИ
// ============================================================
app.get('/api/devlog', (req, res) => res.json({ devlog: db.devlog || [] }));
app.post('/api/devlog/add', (req, res) => {
  const { adminNick, version, title, changes } = req.body || {};
  if (!isAdmin(adminNick)) return res.status(403).json({ error: 'Нет прав' });
  db.devlog.unshift({ version, title, changes, date: Date.now(), author: adminNick });
  if (db.devlog.length > 50) db.devlog.pop();
  logAdmin(adminNick, 'DEVLOG_ADD', '', `v${version}: ${title}`);
  saveDb();
  res.json({ ok: true, devlog: db.devlog });
});

app.get('/api/images', (req, res) => res.json({ images: db.customImages || {} }));
app.post('/api/images/save', (req, res) => {
  const { adminNick, key, dataUrl } = req.body || {};
  if (!isAdmin(adminNick)) return res.status(403).json({ error: 'Нет прав' });
  if (!key || !dataUrl || !dataUrl.startsWith('data:image/')) return res.status(400).json({ error: 'Некорректные данные' });
  if (!db.customImages) db.customImages = {};
  db.customImages[key] = dataUrl;
  saveDb();
  res.json({ ok: true });
});
app.post('/api/images/delete', (req, res) => {
  const { adminNick, key } = req.body || {};
  if (!isAdmin(adminNick)) return res.status(403).json({ error: 'Нет прав' });
  if (db.customImages?.[key]) { delete db.customImages[key]; saveDb(); }
  res.json({ ok: true });
});

// ============================================================
//  ПУБЛИЧНЫЙ ПРОФИЛЬ
// ============================================================
function publicUser(u) {
  return {
    nick: u.nick, isAdmin: !!u.isAdmin, isBanned: !!u.isBanned,
    paws: u.paws || 0, coins: u.coins || 0, cones: u.cones || 0,
    cases: u.cases || {}, ownedHeroes: u.ownedHeroes || [], everOwned: u.everOwned || [],
    selectedHero: u.selectedHero || null, heroUpgrades: u.heroUpgrades || {},
    boosts: u.boosts || { dmg: 0, speed: 0 }, friends: u.friends || [],
    bp: u.bp || { level: 1, xp: 0, freeClaimed: 0, paidClaimed: 0, paid: false, freeAllUnlocked: false, paidAllUnlocked: false }
  };
}

// ============================================================
//  НАЧАЛЬНЫЕ ДАННЫЕ
// ============================================================
if (!db.devlog || db.devlog.length === 0) {
  db.devlog = [
    { version: '1.0', title: 'Запуск игры', changes: 'Регистрация, кейсы, бой, админ-панель', date: Date.now(), author: 'Система' },
    { version: '2.0', title: 'Глобальное обновление', changes: 'Новый бой, монеты, способности, БП, девблог, загрузка фото', date: Date.now(), author: 'Система' },
    { version: '3.0', title: 'Панель Власти и Аукцион', changes: 'Аукцион как в Standoff, уведомления, сезоны, сброс прогресса, бан, глобальные множители', date: Date.now(), author: 'Система' }
  ];
  saveDb();
}
if (!db.seasons || db.seasons.length === 0) {
  db.seasons = [{ number: 1, name: 'Новогодняя лапка', createdAt: Date.now(), author: 'Система' }];
  saveDb();
}

app.listen(PORT, () => {
  console.log(`Сервер запущен: http://localhost:${PORT}`);
  console.log(`Супер-админ: ${SUPER_ADMIN_NICK}`);
});