const path = require('path');
require('dotenv').config();
if (!process.env.SUPABASE_URL) require('dotenv').config({ path: path.join(__dirname, 'hhh.env') });
const express = require('express');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3000;
const SUPER_ADMIN_NICK = 'Burmaldez';

const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
const dbReady = !!(SB_URL && SB_KEY);
const supabase = dbReady ? createClient(SB_URL, SB_KEY, { auth: { persistSession: false } }) : null;
if (!dbReady) console.error('НЕТ SUPABASE_URL / SUPABASE_SERVICE_KEY (env или hhh.env) — API отдаст 503, сайт работает в офлайн-режиме');

app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const ah = fn => async (req, res) => {
  if (!supabase) return res.status(503).json({ error: 'База не подключена (проверь env на Render)' });
  try { await fn(req, res); } catch (e) { console.error(e); res.status(500).json({ error: e.message || 'Ошибка сервера' }); }
};

function dbToUser(row) {
  if (!row) return null;
  return {
    nick: row.nick, isAdmin: row.is_admin, isBanned: row.is_banned,
    paws: row.paws || 0, coins: row.coins || 0, cones: row.cones || 0,
    cases: row.cases || { common: 0, rare: 0, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
    ownedHeroes: row.owned_heroes || [], everOwned: row.ever_owned || [],
    selectedHero: row.selected_hero || null, heroUpgrades: row.hero_upgrades || {},
    boosts: row.boosts || { dmg: 0, speed: 0 }, friends: row.friends || [],
    bp: row.bp || { level: 1, xp: 0, freeClaimed: 0, paidClaimed: 0, paid: false, freeAllUnlocked: false, paidAllUnlocked: false },
    streak: row.streak || 0, lastDaily: row.last_daily, dailyClaimedToday: row.daily_claimed_today || false,
    quests: row.quests || { daily: [], weekly: [], lastDaily: null, lastWeekly: null },
    achievements: row.achievements || [],
    stats: row.stats || { kills: 0, waves: 0, wins: 0, games: 0, bossKills: 0, bossesSeen: 0 },
    pity: row.pity || { common: 0, rare: 0, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
    cosmetics: row.cosmetics || { owned: [], equipped: { frame: null, title: null, bg: 'default' } },
    selectedMap: row.selected_map || 'maze', backgrounds: row.backgrounds || [], activeBg: row.active_bg || 'default'
  };
}
async function isAdmin(nick) {
  const { data } = await supabase.from('players').select('is_admin').eq('nick', nick).maybeSingle();
  return !!data?.is_admin;
}
async function isSuperAdmin(nick) { return nick === SUPER_ADMIN_NICK; }
async function notify(nick, text) { await supabase.from('notifications').insert({ nick, text }); }
async function logAdmin(adminNick, action, target, details) {
  await supabase.from('admin_log').insert({ admin: adminNick, action, target: target || '', details: details || '' });
}
const WORLD_DEF = { id: 1, multiplierPaws: 1, multiplierCoins: 1, multiplierXp: 1, eventActive: false, announcement: '', currentSeason: 2, music_url: '' };
async function getWorld() {
  const { data } = await supabase.from('world').select('*').eq('id', 1).maybeSingle();
  if (data) return data;
  const { data: created } = await supabase.from('world').upsert(WORLD_DEF, { onConflict: 'id' }).select().single();
  return created || WORLD_DEF;
}
const STARTER = { rarity: 'common', index: 0 };

/* ================= АККАУНТЫ ================= */
app.post('/api/register', ah(async (req, res) => {
  const nick = String(req.body.nick || '').trim().slice(0, 20);
  const pass = String(req.body.pass || '');
  if (nick.length < 2) return res.status(400).json({ error: 'Ник минимум 2 символа' });
  if (pass.length < 3) return res.status(400).json({ error: 'Пароль минимум 3 символа' });
  const { data: existing } = await supabase.from('players').select('nick').eq('nick', nick).maybeSingle();
  if (existing) return res.status(400).json({ error: 'Ник занят' });
  const { data, error } = await supabase.from('players').insert({
    nick, pass: bcrypt.hashSync(pass, 10), is_admin: nick === SUPER_ADMIN_NICK,
    paws: 120, coins: 30, cones: 0,
    cases: { common: 1, rare: 0, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
    owned_heroes: [STARTER], ever_owned: [STARTER], selected_hero: STARTER
  }).select().single();
  if (error) throw error;
  await notify(nick, 'Добро пожаловать в Лабиринт Лапок! Стартовые 120 🐾 и Common кейс уже в сумке.');
  res.json({ ok: true, user: dbToUser(data) });
}));

app.post('/api/login', ah(async (req, res) => {
  const nick = String(req.body.nick || '').trim();
  const { data } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!data) return res.status(400).json({ error: 'Игрок не найден' });
  if (!bcrypt.compareSync(String(req.body.pass || ''), data.pass)) return res.status(400).json({ error: 'Неверный пароль' });
  if (data.is_banned) return res.status(403).json({ error: 'Аккаунт забанен' });
  res.json({ ok: true, user: dbToUser(data) });
}));

app.get('/api/user/:nick', ah(async (req, res) => {
  const { data } = await supabase.from('players').select('*').eq('nick', req.params.nick).maybeSingle();
  if (!data) return res.status(404).json({ error: 'Не найден' });
  res.json({ user: dbToUser(data) });
}));

app.post('/api/save', ah(async (req, res) => {
  const b = req.body || {};
  const { data: existing } = await supabase.from('players').select('nick').eq('nick', b.nick).maybeSingle();
  if (!existing) return res.status(404).json({ error: 'Не найден' });
  const u = {};
  if (typeof b.paws === 'number') u.paws = Math.max(0, Math.floor(b.paws));
  if (typeof b.coins === 'number') u.coins = Math.max(0, Math.floor(b.coins));
  if (typeof b.cones === 'number') u.cones = Math.max(0, Math.floor(b.cones));
  if (b.cases) u.cases = b.cases;
  if (Array.isArray(b.ownedHeroes)) u.owned_heroes = b.ownedHeroes;
  if (Array.isArray(b.everOwned)) u.ever_owned = b.everOwned;
  if (b.selectedHero) u.selected_hero = b.selectedHero;
  if (b.heroUpgrades) u.hero_upgrades = b.heroUpgrades;
  if (b.boosts) u.boosts = b.boosts;
  if (b.bp) u.bp = b.bp;
  if (b.quests) u.quests = b.quests;
  if (Array.isArray(b.achievements)) u.achievements = b.achievements;
  if (b.stats) u.stats = b.stats;
  if (b.pity) u.pity = b.pity;
  if (b.cosmetics) u.cosmetics = b.cosmetics;
  if (b.selectedMap) u.selected_map = b.selectedMap;
  if (Array.isArray(b.backgrounds)) u.backgrounds = b.backgrounds;
  if (b.activeBg) u.active_bg = b.activeBg;
  if (Array.isArray(b.friends)) u.friends = b.friends;
  if (typeof b.streak === 'number') u.streak = b.streak;
  if (b.lastDaily) u.last_daily = b.lastDaily;
  if (typeof b.dailyClaimedToday === 'boolean') u.daily_claimed_today = b.dailyClaimedToday;
  const { data, error } = await supabase.from('players').update(u).eq('nick', b.nick).select().single();
  if (error) throw error;
  res.json({ ok: true, user: dbToUser(data) });
}));

app.get('/api/ping', (req, res) => res.json({ pong: Date.now(), db: dbReady }));

/* ================= ЕЖЕДНЕВКА / КВЕСТЫ / ДОСТИЖЕНИЯ ================= */
app.post('/api/daily/claim', ah(async (req, res) => {
  const { nick } = req.body || {};
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  const last = user.last_daily ? new Date(user.last_daily).getTime() : 0;
  const hours = (Date.now() - last) / 3600000;
  if (hours < 20) return res.status(400).json({ error: 'Ещё рано — награда раз в 20 часов' });
  const streak = hours < 48 ? (user.streak || 0) + 1 : 1;
  const s = Math.min(streak, 7);
  const paws = 50 + s * 10, coins = 20 + s * 5;
  const caseReward = streak >= 7 ? 'epic' : streak >= 3 ? 'common' : null;
  const cases = { ...(user.cases || {}) };
  if (caseReward) cases[caseReward] = (cases[caseReward] || 0) + 1;
  const { data, error } = await supabase.from('players').update({
    paws: (user.paws || 0) + paws, coins: (user.coins || 0) + coins, cases,
    streak, last_daily: new Date().toISOString(), daily_claimed_today: true
  }).eq('nick', nick).select().single();
  if (error) throw error;
  res.json({ ok: true, user: dbToUser(data), reward: { paws, coins, case: caseReward, streak } });
}));

function getDailyQuests() {
  return [
    { id: 'd_kill_20', text: 'Убей 20 врагов', target: 20, reward: { coins: 30 }, progress: 0, done: false },
    { id: 'd_wave_5', text: 'Пройди 5 волн', target: 5, reward: { paws: 50 }, progress: 0, done: false },
    { id: 'd_case_1', text: 'Открой 1 кейс', target: 1, reward: { coins: 25 }, progress: 0, done: false }
  ];
}
function getWeeklyQuests() {
  return [
    { id: 'w_kill_150', text: 'Убей 150 врагов', target: 150, reward: { paws: 300 }, progress: 0, done: false },
    { id: 'w_win_3', text: 'Победи 3 раза (убей босса)', target: 3, reward: { coins: 200 }, progress: 0, done: false }
  ];
}
app.post('/api/quests/refresh', ah(async (req, res) => {
  const { nick } = req.body || {};
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  const now = Date.now();
  const q = user.quests || { daily: [], weekly: [], lastDaily: null, lastWeekly: null };
  let changed = false;
  if (!q.lastDaily || now - new Date(q.lastDaily).getTime() > 20 * 3600000) { q.daily = getDailyQuests(); q.lastDaily = new Date().toISOString(); changed = true; }
  if (!q.lastWeekly || now - new Date(q.lastWeekly).getTime() > 6.5 * 86400000) { q.weekly = getWeeklyQuests(); q.lastWeekly = new Date().toISOString(); changed = true; }
  if (changed) await supabase.from('players').update({ quests: q }).eq('nick', nick);
  res.json({ quests: q });
}));

app.post('/api/quests/claim', ah(async (req, res) => {
  const { nick, questId } = req.body || {};
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  const q = user.quests || { daily: [], weekly: [] };
  let quest = null;
  for (const list of [q.daily || [], q.weekly || []]) for (const x of list) if (x.id === questId) quest = x;
  if (!quest) return res.status(404).json({ error: 'Квест не найден' });
  if (!(quest.done || quest.progress >= quest.target)) return res.status(400).json({ error: 'Не выполнен' });
  if (quest.claimed) return res.status(400).json({ error: 'Уже получено' });
  quest.claimed = true; quest.done = true;
  const u = { quests: q };
  if (quest.reward.paws) u.paws = (user.paws || 0) + quest.reward.paws;
  if (quest.reward.coins) u.coins = (user.coins || 0) + quest.reward.coins;
  if (quest.reward.case) { const c = { ...(user.cases || {}) }; c[quest.reward.case] = (c[quest.reward.case] || 0) + 1; u.cases = c; }
  const { data, error } = await supabase.from('players').update(u).eq('nick', nick).select().single();
  if (error) throw error;
  res.json({ ok: true, user: dbToUser(data), reward: quest.reward });
}));

const ACHIEVEMENTS = [
  { id: 'a_kills_100', text: '100 убийств', target: 100, stat: 'kills', reward: { coins: 100 } },
  { id: 'a_kills_1000', text: '1000 убийств', target: 1000, stat: 'kills', reward: { paws: 500 } },
  { id: 'a_waves_100', text: '100 волн', target: 100, stat: 'waves', reward: { coins: 200 } },
  { id: 'a_wins_10', text: '10 побед', target: 10, stat: 'wins', reward: { paws: 300 } },
  { id: 'a_games_50', text: '50 боёв', target: 50, stat: 'games', reward: { coins: 150 } }
];
app.post('/api/achievements/check', ah(async (req, res) => {
  const { nick, stats } = req.body || {};
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  const achievements = [...(user.achievements || [])];
  let updated = false, rp = 0, rc = 0;
  for (const a of ACHIEVEMENTS) {
    if (achievements.some(x => x.id === a.id && x.unlocked)) continue;
    const value = (stats && stats[a.stat]) ?? (user.stats?.[a.stat] || 0);
    if (value >= a.target) {
      achievements.push({ id: a.id, text: a.text, unlocked: true, time: Date.now() });
      rp += a.reward.paws || 0; rc += a.reward.coins || 0; updated = true;
      await notify(nick, 'Достижение: ' + a.text + '!');
    }
  }
  if (updated) await supabase.from('players').update({ achievements, paws: (user.paws || 0) + rp, coins: (user.coins || 0) + rc }).eq('nick', nick);
  const { data } = await supabase.from('players').select('*').eq('nick', nick).single();
  res.json({ ok: true, user: dbToUser(data), unlocked: updated });
}));

/* ================= КАРТИНКИ / ИМЕНА / ФОНЫ ================= */
app.get('/api/images', ah(async (req, res) => {
  const { data } = await supabase.from('images').select('key,data_url').not('key', 'like', 'bg:%').not('key', 'like', 'name:%');
  const images = {}; (data || []).forEach(r => { images[r.key] = r.data_url; });
  res.json({ images });
}));
app.post('/api/images/save', ah(async (req, res) => {
  const { adminNick, key, dataUrl } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  if (!key || !dataUrl || !dataUrl.startsWith('data:image/')) return res.status(400).json({ error: 'Нужен файл-картинка' });
  await supabase.from('images').upsert({ key, data_url: dataUrl }, { onConflict: 'key' });
  await logAdmin(adminNick, 'IMAGE_SAVE', key, '');
  res.json({ ok: true });
}));
app.post('/api/images/delete', ah(async (req, res) => {
  const { adminNick, key } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  await supabase.from('images').delete().eq('key', key);
  res.json({ ok: true });
}));
app.get('/api/names', ah(async (req, res) => {
  const { data } = await supabase.from('images').select('key,data_url').like('key', 'name:%');
  const names = {}; (data || []).forEach(r => { names[r.key.slice(5)] = r.data_url; });
  res.json({ names });
}));
app.post('/api/names/set', ah(async (req, res) => {
  const { adminNick, key, name } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  const text = String(name || '').trim().slice(0, 40);
  if (!key || !text) return res.status(400).json({ error: 'Пустое имя' });
  await supabase.from('images').upsert({ key: 'name:' + key, data_url: text }, { onConflict: 'key' });
  await logAdmin(adminNick, 'NAME_SET', key, text);
  res.json({ ok: true });
}));
app.post('/api/names/delete', ah(async (req, res) => {
  const { adminNick, key } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  await supabase.from('images').delete().eq('key', 'name:' + key);
  res.json({ ok: true });
}));
app.get('/api/bg/get', ah(async (req, res) => {
  const { data } = await supabase.from('images').select('key,data_url').like('key', 'bg:%');
  const bgs = {}; (data || []).forEach(r => { bgs[r.key.slice(3)] = r.data_url; });
  res.json({ bgs });
}));
app.post('/api/bg/save', ah(async (req, res) => {
  const { adminNick, key, dataUrl } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  if (!key || !dataUrl || !dataUrl.startsWith('data:image/')) return res.status(400).json({ error: 'Нужен файл-картинка' });
  await supabase.from('images').upsert({ key: 'bg:' + key, data_url: dataUrl }, { onConflict: 'key' });
  res.json({ ok: true });
}));

/* ================= УВЕДОМЛЕНИЯ / ДРУЗЬЯ / ЧАТ ================= */
app.get('/api/notifications/:nick', ah(async (req, res) => {
  const { data } = await supabase.from('notifications').select('*').eq('nick', req.params.nick).order('time', { ascending: false }).limit(30);
  res.json({ notifications: (data || []).map(n => ({ text: n.text, time: new Date(n.time).getTime(), read: n.read })) });
}));
app.post('/api/notifications/read', ah(async (req, res) => {
  await supabase.from('notifications').update({ read: true }).eq('nick', req.body.nick);
  res.json({ ok: true });
}));
app.post('/api/friends/add', ah(async (req, res) => {
  const { nick, friendNick } = req.body || {};
  if (nick === friendNick) return res.status(400).json({ error: 'Нельзя добавить себя' });
  const { data: a } = await supabase.from('players').select('friends').eq('nick', nick).maybeSingle();
  const { data: b } = await supabase.from('players').select('friends').eq('nick', friendNick).maybeSingle();
  if (!a || !b) return res.status(404).json({ error: 'Игрок не найден' });
  const fa = Array.from(new Set([...(a.friends || []), friendNick]));
  const fb = Array.from(new Set([...(b.friends || []), nick]));
  await supabase.from('players').update({ friends: fa }).eq('nick', nick);
  await supabase.from('players').update({ friends: fb }).eq('nick', friendNick);
  await notify(friendNick, nick + ' добавил тебя в друзья!');
  res.json({ ok: true, friends: fa });
}));
app.post('/api/friends/remove', ah(async (req, res) => {
  const { nick, friendNick } = req.body || {};
  const { data: a } = await supabase.from('players').select('friends').eq('nick', nick).maybeSingle();
  const { data: b } = await supabase.from('players').select('friends').eq('nick', friendNick).maybeSingle();
  if (a) await supabase.from('players').update({ friends: (a.friends || []).filter(x => x !== friendNick) }).eq('nick', nick);
  if (b) await supabase.from('players').update({ friends: (b.friends || []).filter(x => x !== nick) }).eq('nick', friendNick);
  res.json({ ok: true });
}));
app.get('/api/friends/:nick', ah(async (req, res) => {
  const { data } = await supabase.from('players').select('friends').eq('nick', req.params.nick).maybeSingle();
  res.json({ friends: data?.friends || [] });
}));
app.post('/api/chat/send', ah(async (req, res) => {
  const { nick, text } = req.body || {};
  if (!nick || !text) return res.status(400).json({ error: 'Пусто' });
  await supabase.from('chat').insert({ nick, text: String(text).slice(0, 200) });
  res.json({ ok: true });
}));
app.get('/api/chat', ah(async (req, res) => {
  const { data } = await supabase.from('chat').select('*').order('id', { ascending: false }).limit(50);
  res.json({ chat: (data || []).reverse() });
}));

/* ================= РЫНОК ================= */
app.get('/api/market', ah(async (req, res) => {
  const { data } = await supabase.from('market').select('*').order('created_at', { ascending: false });
  res.json({ lots: (data || []).map(l => ({
    id: l.id, seller: l.seller, hero: l.hero, startPrice: l.start_price, maxPrice: l.max_price,
    bid: l.bid || 0, bidder: l.bidder || '', commission: Math.ceil((l.bid || l.start_price) * 0.05),
    createdAt: new Date(l.created_at).getTime()
  })) });
}));
app.post('/api/market/sell', ah(async (req, res) => {
  const { nick, hero, startPrice, maxPrice } = req.body || {};
  if (!hero || !hero.rarity || hero.index == null) return res.status(400).json({ error: 'Некорректный герой' });
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  const key = hero.rarity + '-' + hero.index;
  const owned = [...(user.owned_heroes || [])];
  const idx = owned.findIndex(h => h.rarity + '-' + h.index === key);
  if (idx === -1) return res.status(400).json({ error: 'Нет такого героя' });
  if (owned.length <= 1) return res.status(400).json({ error: 'Нельзя продать последнего героя' });
  owned.splice(idx, 1);
  const upd = { owned_heroes: owned };
  if (user.selected_hero && user.selected_hero.rarity + '-' + user.selected_hero.index === key) upd.selected_hero = null;
  await supabase.from('players').update(upd).eq('nick', nick);
  const s = Math.max(1, Math.floor(startPrice || 1)), m = Math.max(s, Math.floor(maxPrice || s));
  const { data, error } = await supabase.from('market').insert({ seller: nick, hero, start_price: s, max_price: m, bid: 0, bidder: null }).select().single();
  if (error) throw error;
  res.json({ ok: true, lot: data });
}));
async function marketTransfer(lot, buyerNick, price) {
  const comm = Math.ceil(price * 0.05);
  const { data: seller } = await supabase.from('players').select('paws').eq('nick', lot.seller).maybeSingle();
  if (seller) await supabase.from('players').update({ paws: (seller.paws || 0) + price - comm }).eq('nick', lot.seller);
  const { data: buyer } = await supabase.from('players').select('*').eq('nick', buyerNick).maybeSingle();
  if (buyer) await supabase.from('players').update({
    paws: (buyer.paws || 0) - price,
    owned_heroes: [...(buyer.owned_heroes || []), lot.hero],
    ever_owned: [...(buyer.ever_owned || []), lot.hero]
  }).eq('nick', buyerNick);
  await supabase.from('market').delete().eq('id', lot.id);
  await notify(lot.seller, 'Твой лот (' + lot.hero.rarity + ') продан за ' + price + ' 🐾 (комиссия ' + comm + ')');
  await notify(buyerNick, 'Выкуплен герой ' + lot.hero.rarity + ' за ' + price + ' 🐾!');
}
app.post('/api/market/bid', ah(async (req, res) => {
  const { nick, lotId, amount } = req.body || {};
  const { data: lot } = await supabase.from('market').select('*').eq('id', lotId).maybeSingle();
  if (!lot) return res.status(404).json({ error: 'Лот не найден' });
  if (nick === lot.seller) return res.status(400).json({ error: 'Нельзя ставить на свой лот' });
  const bid = Math.floor(amount || 0);
  const minBid = (lot.bid || 0) > 0 ? lot.bid + Math.max(1, Math.ceil(lot.bid * 0.05)) : lot.start_price;
  if (bid < minBid) return res.status(400).json({ error: 'Минимум ' + minBid });
  if (bid > lot.max_price) return res.status(400).json({ error: 'Максимум ' + lot.max_price });
  const { data: buyer } = await supabase.from('players').select('paws').eq('nick', nick).maybeSingle();
  if (!buyer || (buyer.paws || 0) < bid) return res.status(400).json({ error: 'Не хватает лапок' });
  if (lot.bidder && lot.bid > 0) {
    const { data: prev } = await supabase.from('players').select('paws').eq('nick', lot.bidder).maybeSingle();
    if (prev) await supabase.from('players').update({ paws: (prev.paws || 0) + lot.bid }).eq('nick', lot.bidder);
    await notify(lot.bidder, 'Твою ставку перебили — ' + lot.bid + ' 🐾 возвращены');
  }
  await supabase.from('players').update({ paws: (buyer.paws || 0) - bid }).eq('nick', nick);
  if (bid >= lot.max_price) await marketTransfer(lot, nick, bid);
  else {
    await supabase.from('market').update({ bid, bidder: nick }).eq('id', lotId);
    await notify(lot.seller, 'Новая ставка на твой лот: ' + bid + ' 🐾');
  }
  res.json({ ok: true });
}));
app.post('/api/market/buyout', ah(async (req, res) => {
  const { nick, lotId } = req.body || {};
  const { data: lot } = await supabase.from('market').select('*').eq('id', lotId).maybeSingle();
  if (!lot) return res.status(404).json({ error: 'Лот не найден' });
  if (nick === lot.seller) return res.status(400).json({ error: 'Это твой лот' });
  const price = lot.max_price;
  const { data: buyer } = await supabase.from('players').select('paws').eq('nick', nick).maybeSingle();
  if (!buyer || (buyer.paws || 0) < price) return res.status(400).json({ error: 'Не хватает лапок' });
  if (lot.bidder && lot.bid > 0 && lot.bidder !== nick) {
    const { data: prev } = await supabase.from('players').select('paws').eq('nick', lot.bidder).maybeSingle();
    if (prev) await supabase.from('players').update({ paws: (prev.paws || 0) + lot.bid }).eq('nick', lot.bidder);
  }
  await marketTransfer(lot, nick, price);
  res.json({ ok: true });
}));

/* ================= ЛИДЕРБОРД / МИР / СЕЗОНЫ / ДЕВБЛОГ ================= */
app.get('/api/leaderboard', ah(async (req, res) => {
  const { data } = await supabase.from('players').select('nick,paws,is_admin').order('paws', { ascending: false }).limit(50);
  res.json({ leaders: (data || []).map(u => ({ nick: u.nick, paws: u.paws, isAdmin: u.is_admin })) });
}));
app.get('/api/admins', ah(async (req, res) => {
  const { data } = await supabase.from('players').select('nick,paws').eq('is_admin', true);
  res.json({ admins: (data || []).map(u => ({ nick: u.nick, paws: u.paws })) });
}));
app.get('/api/world', ah(async (req, res) => { res.json({ world: await getWorld() }); }));
app.get('/api/seasons', ah(async (req, res) => {
  const { data } = await supabase.from('seasons').select('*').order('number');
  const w = await getWorld();
  res.json({ seasons: data || [], current: w.currentSeason || 2 });
}));
app.post('/api/seasons/add', ah(async (req, res) => {
  const { adminNick, number, name } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  await supabase.from('seasons').insert({ number, name, author: adminNick });
  res.json({ ok: true });
}));
app.get('/api/devlog', ah(async (req, res) => {
  const { data } = await supabase.from('devlog').select('*').order('id', { ascending: false }).limit(50);
  res.json({ devlog: data || [] });
}));
app.post('/api/devlog/add', ah(async (req, res) => {
  const { adminNick, version, title, changes } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  await supabase.from('devlog').insert({ version, title, changes, author: adminNick });
  res.json({ ok: true });
}));
app.post('/api/music/set', ah(async (req, res) => {
  const { adminNick, url } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  await supabase.from('world').upsert({ id: 1, music_url: url || '' }, { onConflict: 'id' });
  res.json({ ok: true });
}));

/* ================= СКИДКИ ================= */
app.get('/api/discounts', ah(async (req, res) => {
  const { data } = await supabase.from('discounts').select('*');
  res.json({ discounts: data || [] });
}));
app.post('/api/discounts/set', ah(async (req, res) => {
  const { adminNick, caseKey, percent } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  await supabase.from('discounts').upsert({ case_key: caseKey, percent: Math.max(0, Math.min(90, parseInt(percent) || 0)) }, { onConflict: 'case_key' });
  res.json({ ok: true });
}));
app.post('/api/discounts/clear', ah(async (req, res) => {
  if (!(await isSuperAdmin(req.body.adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  await supabase.from('discounts').delete().neq('case_key', '');
  res.json({ ok: true });
}));

/* ================= АДМИН ================= */
app.get('/api/admin/allPlayers/:adminNick', ah(async (req, res) => {
  if (!(await isAdmin(req.params.adminNick))) return res.status(403).json({ error: 'Нет прав' });
  const { data } = await supabase.from('players').select('nick,is_admin,is_banned,paws,coins,cones,bp,owned_heroes');
  res.json({ players: (data || []).map(u => ({
    nick: u.nick, isAdmin: u.is_admin, isBanned: u.is_banned, paws: u.paws, coins: u.coins, cones: u.cones,
    bpLevel: u.bp?.level || 1, heroes: (u.owned_heroes || []).length
  })) });
}));
app.post('/api/admin/setAdmin', ah(async (req, res) => {
  const { adminNick, targetNick, value } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  if (targetNick === SUPER_ADMIN_NICK && !value) return res.status(400).json({ error: 'Нельзя снять супер-админа' });
  await supabase.from('players').update({ is_admin: !!value }).eq('nick', targetNick);
  await logAdmin(adminNick, value ? 'GRANT_ADMIN' : 'REVOKE_ADMIN', targetNick, '');
  await notify(targetNick, value ? 'Тебе выданы права админа!' : 'Твои права админа сняты');
  res.json({ ok: true });
}));
app.post('/api/admin/ban', ah(async (req, res) => {
  const { adminNick, targetNick, value } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  if (targetNick === SUPER_ADMIN_NICK) return res.status(400).json({ error: 'Нельзя забанить супер-админа' });
  await supabase.from('players').update({ is_banned: !!value }).eq('nick', targetNick);
  await logAdmin(adminNick, value ? 'BAN' : 'UNBAN', targetNick, '');
  res.json({ ok: true });
}));
app.post('/api/admin/deletePlayer', ah(async (req, res) => {
  const { adminNick, targetNick } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  if (targetNick === SUPER_ADMIN_NICK) return res.status(400).json({ error: 'Нельзя удалить супер-админа' });
  await supabase.from('players').delete().eq('nick', targetNick);
  await logAdmin(adminNick, 'DELETE', targetNick, '');
  res.json({ ok: true });
}));
app.post('/api/admin/resetProgress', ah(async (req, res) => {
  const { adminNick, targetNick } = req.body || {};
  const nick = targetNick || adminNick;
  if (nick !== adminNick && !(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  const { data, error } = await supabase.from('players').update({
    paws: 120, coins: 30, cones: 0,
    cases: { common: 1, rare: 0, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
    owned_heroes: [STARTER], ever_owned: [STARTER], selected_hero: STARTER,
    hero_upgrades: {}, boosts: { dmg: 0, speed: 0 },
    bp: { level: 1, xp: 0, freeClaimed: 0, paidClaimed: 0, paid: false, freeAllUnlocked: false, paidAllUnlocked: false },
    streak: 0, last_daily: null, daily_claimed_today: false,
    quests: { daily: [], weekly: [], lastDaily: null, lastWeekly: null },
    achievements: [], stats: { kills: 0, waves: 0, wins: 0, games: 0, bossKills: 0, bossesSeen: 0 },
    pity: { common: 0, rare: 0, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 }
  }).eq('nick', nick).select().single();
  if (error) throw error;
  res.json({ ok: true, user: dbToUser(data) });
}));
app.post('/api/admin/give', ah(async (req, res) => {
  const { adminNick, targetNick, paws, coins, cones, bpLevel } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  const { data: target } = await supabase.from('players').select('*').eq('nick', targetNick).maybeSingle();
  if (!target) return res.status(404).json({ error: 'Цель не найдена' });
  const u = {};
  if (paws) u.paws = (target.paws || 0) + Number(paws);
  if (coins) u.coins = (target.coins || 0) + Number(coins);
  if (cones) u.cones = (target.cones || 0) + Number(cones);
  if (bpLevel) u.bp = { ...(target.bp || {}), level: Math.min(30, Math.max(1, Number(bpLevel))) };
  const { data, error } = await supabase.from('players').update(u).eq('nick', targetNick).select().single();
  if (error) throw error;
  await logAdmin(adminNick, 'GIVE', targetNick, JSON.stringify({ paws, coins, cones, bpLevel }));
  if (targetNick !== adminNick) await notify(targetNick, 'Админ выдал тебе ресурсы!');
  res.json({ ok: true, user: dbToUser(data) });
}));
app.post('/api/admin/giveHero', ah(async (req, res) => {
  const { adminNick, targetNick, rarity, index } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  if (!rarity || index == null) return res.status(400).json({ error: 'Некорректный герой' });
  const { data: target } = await supabase.from('players').select('*').eq('nick', targetNick).maybeSingle();
  if (!target) return res.status(404).json({ error: 'Цель не найдена' });
  const key = rarity + '-' + index;
  const owned = [...(target.owned_heroes || [])], ever = [...(target.ever_owned || [])];
  if (!owned.some(h => h.rarity + '-' + h.index === key)) owned.push({ rarity, index });
  if (!ever.some(h => h.rarity + '-' + h.index === key)) ever.push({ rarity, index });
  const { data, error } = await supabase.from('players').update({ owned_heroes: owned, ever_owned: ever }).eq('nick', targetNick).select().single();
  if (error) throw error;
  await logAdmin(adminNick, 'GIVE_HERO', targetNick, key);
  res.json({ ok: true, user: dbToUser(data) });
}));
app.post('/api/admin/world', ah(async (req, res) => {
  const { adminNick, ...rest } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  const allowed = ['multiplierPaws', 'multiplierCoins', 'multiplierXp', 'eventActive', 'announcement', 'currentSeason', 'music_url'];
  const u = { id: 1 }; allowed.forEach(k => { if (rest[k] !== undefined) u[k] = rest[k]; });
  const { data } = await supabase.from('world').upsert(u, { onConflict: 'id' }).select().single();
  res.json({ ok: true, world: data });
}));
app.post('/api/admin/clearMarket', ah(async (req, res) => {
  if (!(await isAdmin(req.body.adminNick))) return res.status(403).json({ error: 'Нет прав' });
  await supabase.from('market').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  res.json({ ok: true });
}));
app.post('/api/super/broadcastCase', ah(async (req, res) => {
  const { adminNick, caseKey, count } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  const { data: all } = await supabase.from('players').select('nick,cases');
  for (const p of (all || [])) {
    const cases = { ...(p.cases || {}) };
    cases[caseKey] = (cases[caseKey] || 0) + (Number(count) || 1);
    await supabase.from('players').update({ cases }).eq('nick', p.nick);
    await notify(p.nick, 'Раздача от ' + adminNick + ': ' + caseKey + ' кейс ×' + (Number(count) || 1) + '!');
  }
  await logAdmin(adminNick, 'BROADCAST', 'ALL', caseKey + ' x' + count);
  res.json({ ok: true });
}));

/* ================= ЛОББИ ================= */
app.post('/api/lobby/create', ah(async (req, res) => {
  const { nick } = req.body || {};
  if (!nick) return res.status(400).json({ error: 'Нет ника' });
  const id = Math.random().toString(36).slice(2, 7).toUpperCase();
  const { data, error } = await supabase.from('lobbies').insert({
    id, host: nick, mode: 'maze', players: [{ nick, x: 80, y: 80, hp: 100 }], chat: [], started: false
  }).select().single();
  if (error) throw error;
  res.json({ ok: true, lobby: data });
}));
app.post('/api/lobby/join', ah(async (req, res) => {
  const { nick, id } = req.body || {};
  const { data: lobby } = await supabase.from('lobbies').select('*').eq('id', String(id || '').toUpperCase()).maybeSingle();
  if (!lobby) return res.status(404).json({ error: 'Лобби не найдено' });
  const players = [...(lobby.players || [])];
  if (!players.find(p => p.nick === nick)) players.push({ nick, x: 120, y: 80, hp: 100 });
  const { data } = await supabase.from('lobbies').update({ players }).eq('id', lobby.id).select().single();
  res.json({ ok: true, lobby: data });
}));
app.get('/api/lobby/:id', ah(async (req, res) => {
  const { data } = await supabase.from('lobbies').select('*').eq('id', req.params.id.toUpperCase()).maybeSingle();
  if (!data) return res.status(404).json({ error: 'Не найдено' });
  res.json({ lobby: data });
}));
app.post('/api/lobby/sync', ah(async (req, res) => {
  const { nick, id, x, y, hp } = req.body || {};
  const { data: lobby } = await supabase.from('lobbies').select('*').eq('id', id).maybeSingle();
  if (!lobby) return res.status(404).json({ error: 'Не найдено' });
  const players = (lobby.players || []).map(p => p.nick === nick ? { ...p, x, y, hp } : p);
  await supabase.from('lobbies').update({ players }).eq('id', id);
  res.json({ ok: true, players });
}));
app.post('/api/lobby/chat', ah(async (req, res) => {
  const { nick, id, text } = req.body || {};
  const { data: lobby } = await supabase.from('lobbies').select('*').eq('id', id).maybeSingle();
  if (!lobby) return res.status(404).json({ error: 'Не найдено' });
  const chat = [...(lobby.chat || []), { nick, text: String(text || '').slice(0, 200), time: Date.now() }].slice(-50);
  await supabase.from('lobbies').update({ chat }).eq('id', id);
  res.json({ ok: true });
}));
app.post('/api/lobby/start', ah(async (req, res) => {
  const { nick, id } = req.body || {};
  const { data: lobby } = await supabase.from('lobbies').select('*').eq('id', id).maybeSingle();
  if (!lobby) return res.status(404).json({ error: 'Не найдено' });
  if (lobby.host !== nick) return res.status(403).json({ error: 'Только лидер' });
  await supabase.from('lobbies').update({ started: true }).eq('id', id);
  res.json({ ok: true });
}));
app.post('/api/lobby/leave', ah(async (req, res) => {
  const { nick, id } = req.body || {};
  const { data: lobby } = await supabase.from('lobbies').select('*').eq('id', id).maybeSingle();
  if (!lobby) return res.json({ ok: true });
  const players = (lobby.players || []).filter(p => p.nick !== nick);
  if (players.length === 0) await supabase.from('lobbies').delete().eq('id', id);
  else await supabase.from('lobbies').update({ players, host: lobby.host === nick ? players[0].nick : lobby.host }).eq('id', id);
  res.json({ ok: true });
}));

/* ================= СТАРТ ================= */
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Не найдено' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
app.listen(PORT, () => {
  console.log('Сервер запущен на порту ' + PORT + ' · Супер-админ: ' + SUPER_ADMIN_NICK + ' · БД: ' + (dbReady ? 'OK' : 'НЕТ'));
});