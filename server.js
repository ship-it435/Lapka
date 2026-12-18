require('dotenv').config();
const express = require('express');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3000;
const SUPER_ADMIN_NICK = 'Burmaldez';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
  { auth: { persistSession: false } }
);

app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
//  ХЕЛПЕРЫ
// ============================================================
function dbToUser(row) {
  return {
    nick: row.nick,
    isAdmin: row.is_admin,
    isBanned: row.is_banned,
    paws: row.paws,
    coins: row.coins,
    cones: row.cones,
    cases: row.cases,
    ownedHeroes: row.owned_heroes,
    everOwned: row.ever_owned,
    selectedHero: row.selected_hero,
    heroUpgrades: row.hero_upgrades,
    boosts: row.boosts,
    friends: row.friends,
    bp: row.bp,
    streak: row.streak || 0,
    lastDaily: row.last_daily,
    dailyClaimedToday: row.daily_claimed_today || false,
    quests: row.quests || { daily: [], weekly: [], lastDaily: null, lastWeekly: null },
    achievements: row.achievements || [],
    stats: row.stats || { kills: 0, waves: 0, wins: 0, games: 0, bossKills: 0, bossesSeen: 0 },
    pity: row.pity || { common: 0, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
    cosmetics: row.cosmetics || { owned: [], equipped: { frame: null, title: null } },
    selectedMap: row.selected_map || 'arena'
  };
}

async function isAdmin(nick) {
  const { data } = await supabase.from('players').select('is_admin').eq('nick', nick).maybeSingle();
  return !!data?.is_admin;
}
async function isSuperAdmin(nick) {
  return nick === SUPER_ADMIN_NICK;
}
async function notify(nick, text) {
  await supabase.from('notifications').insert({ nick, text });
}
async function logAdmin(adminNick, action, target, details) {
  await supabase.from('admin_log').insert({ admin: adminNick, action, target: target || '', details: details || '' });
}

// ============================================================
//  АККАУНТЫ
// ============================================================
app.post('/api/register', async (req, res) => {
  const { nick, pass } = req.body || {};
  if (!nick || nick.length < 2) return res.status(400).json({ error: 'Ник минимум 2 символа' });
  if (!pass || pass.length < 3) return res.status(400).json({ error: 'Пароль минимум 3 символа' });
  const { data: existing } = await supabase.from('players').select('nick').eq('nick', nick).maybeSingle();
  if (existing) return res.status(400).json({ error: 'Ник занят' });

  const { data, error } = await supabase.from('players').insert({
    nick, pass: bcrypt.hashSync(pass, 10),
    is_admin: nick === SUPER_ADMIN_NICK,
    cases: { common: 1, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 }
  }).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, user: dbToUser(data) });
});

app.post('/api/login', async (req, res) => {
  const { nick, pass } = req.body || {};
  const { data, error } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (error || !data) return res.status(400).json({ error: 'Не найден' });
  if (!bcrypt.compareSync(pass, data.pass)) return res.status(400).json({ error: 'Неверный пароль' });
  if (data.is_banned) return res.status(403).json({ error: 'Аккаунт забанен' });
  res.json({ ok: true, user: dbToUser(data) });
});

app.get('/api/user/:nick', async (req, res) => {
  const { data, error } = await supabase.from('players').select('*').eq('nick', req.params.nick).maybeSingle();
  if (error || !data) return res.status(404).json({ error: 'Не найден' });
  res.json({ user: dbToUser(data) });
});

app.post('/api/save', async (req, res) => {
  const body = req.body || {};
  const { data: existing } = await supabase.from('players').select('*').eq('nick', body.nick).maybeSingle();
  if (!existing) return res.status(404).json({ error: 'Не найден' });

  const updates = {};
  if (typeof body.paws === 'number') updates.paws = body.paws;
  if (typeof body.coins === 'number') updates.coins = body.coins;
  if (typeof body.cones === 'number') updates.cones = body.cones;
  if (body.cases) updates.cases = body.cases;
  if (Array.isArray(body.ownedHeroes)) updates.owned_heroes = body.ownedHeroes;
  if (Array.isArray(body.everOwned)) updates.ever_owned = body.everOwned;
  if (body.selectedHero) updates.selected_hero = body.selectedHero;
  if (body.heroUpgrades) updates.hero_upgrades = body.heroUpgrades;
  if (body.boosts) updates.boosts = body.boosts;
  if (body.bp) updates.bp = body.bp;
  if (body.quests) updates.quests = body.quests;
  if (body.achievements) updates.achievements = body.achievements;
  if (body.stats) updates.stats = body.stats;
  if (body.pity) updates.pity = body.pity;
  if (body.cosmetics) updates.cosmetics = body.cosmetics;
  if (body.selectedMap) updates.selected_map = body.selectedMap;

  const { data, error } = await supabase.from('players').update(updates).eq('nick', body.nick).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, user: dbToUser(data) });
});

app.get('/api/ping', (req, res) => res.json({ pong: Date.now() }));

// ============================================================
//  ЕЖЕДНЕВНАЯ НАГРАДА (один раз в 24ч, стрик)
// ============================================================
app.post('/api/daily/claim', async (req, res) => {
  const { nick } = req.body || {};
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });

  const now = Date.now();
  const last = user.last_daily ? new Date(user.last_daily).getTime() : 0;
  const hoursSince = (now - last) / 3600000;
  if (hoursSince < 20) return res.status(400).json({ error: 'Уже получено сегодня. Приходи через 24ч' });

  // стрик
  let streak = user.streak || 0;
  if (hoursSince < 48) streak++; else streak = 1;

  // награда: базовая + за стрик
  const basePaws = 50 + Math.min(streak, 7) * 10;
  const baseCoins = 20 + Math.min(streak, 7) * 5;
  let caseReward = null;
  if (streak >= 7) caseReward = 'epic';
  else if (streak >= 3) caseReward = 'common';

  const newCases = { ...user.cases };
  if (caseReward) newCases[caseReward] = (newCases[caseReward] || 0) + 1;

  const { data, error } = await supabase.from('players').update({
    paws: (user.paws || 0) + basePaws,
    coins: (user.coins || 0) + baseCoins,
    cases: newCases,
    streak,
    last_daily: new Date().toISOString(),
    daily_claimed_today: true
  }).eq('nick', nick).select().single();

  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, user: dbToUser(data), reward: { paws: basePaws, coins: baseCoins, case: caseReward, streak } });
});

// ============================================================
//  КВЕСТЫ (серверные — ежедневные и еженедельные)
// ============================================================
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
    { id: 'w_win_3', text: 'Победи 3 раза', target: 3, reward: { coins: 200 }, progress: 0, done: false }
  ];
}

app.post('/api/quests/refresh', async (req, res) => {
  const { nick } = req.body || {};
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });

  const now = Date.now();
  const q = user.quests || { daily: [], weekly: [], lastDaily: null, lastWeekly: null };
  let changed = false;
  if (!q.lastDaily || now - new Date(q.lastDaily).getTime() > 20 * 3600000) {
    q.daily = getDailyQuests(); q.lastDaily = new Date().toISOString(); changed = true;
  }
  if (!q.lastWeekly || now - new Date(q.lastWeekly).getTime() > 6.5 * 86400000) {
    q.weekly = getWeeklyQuests(); q.lastWeekly = new Date().toISOString(); changed = true;
  }
  if (changed) await supabase.from('players').update({ quests: q }).eq('nick', nick);
  res.json({ quests: q });
});

app.post('/api/quests/progress', async (req, res) => {
  const { nick, questId, delta } = req.body || {};
  const { data: user } = await supabase.from('players').select('quests').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  const q = user.quests || { daily: [], weekly: [], lastDaily: null, lastWeekly: null };
  let found = false;
  for (const list of [q.daily, q.weekly]) {
    for (const quest of list) {
      if (quest.id === questId && !quest.done) {
        quest.progress = Math.min(quest.target, (quest.progress || 0) + (delta || 1));
        if (quest.progress >= quest.target) quest.done = true;
        found = true;
      }
    }
  }
  if (found) await supabase.from('players').update({ quests: q }).eq('nick', nick);
  res.json({ ok: true, quests: q });
});

app.post('/api/quests/claim', async (req, res) => {
  const { nick, questId } = req.body || {};
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  const q = user.quests || { daily: [], weekly: [], lastDaily: null, lastWeekly: null };
  let quest = null;
  for (const list of [q.daily, q.weekly]) {
    for (const x of list) { if (x.id === questId) { quest = x; break; } }
  }
  if (!quest) return res.status(404).json({ error: 'Квест не найден' });
  if (!quest.done) return res.status(400).json({ error: 'Не выполнен' });
  if (quest.claimed) return res.status(400).json({ error: 'Уже получено' });

  quest.claimed = true;
  const updates = { quests: q };
  if (quest.reward.paws) updates.paws = (user.paws || 0) + quest.reward.paws;
  if (quest.reward.coins) updates.coins = (user.coins || 0) + quest.reward.coins;
  if (quest.reward.case) {
    const cases = { ...user.cases };
    cases[quest.reward.case] = (cases[quest.reward.case] || 0) + 1;
    updates.cases = cases;
  }
  const { data } = await supabase.from('players').update(updates).eq('nick', nick).select().single();
  res.json({ ok: true, user: dbToUser(data), reward: quest.reward });
});

// ============================================================
//  PITY (гарантированный топ)
// ============================================================
app.post('/api/pity/roll', async (req, res) => {
  // Клиент просто увеличивает счётчики при открытии кейса
  const { nick, rarity } = req.body || {};
  const { data: user } = await supabase.from('players').select('pity').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  const pity = user.pity || { common: 0, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 };
  if (pity[rarity] !== undefined) pity[rarity] = (pity[rarity] || 0) + 1;
  await supabase.from('players').update({ pity }).eq('nick', nick);
  res.json({ ok: true, pity });
});

// ============================================================
//  ДОСТИЖЕНИЯ
// ============================================================
const ACHIEVEMENTS = [
  { id: 'a_kills_100', text: '100 убийств', target: 100, stat: 'kills', reward: { coins: 100 } },
  { id: 'a_kills_1000', text: '1000 убийств', target: 1000, stat: 'kills', reward: { paws: 500 } },
  { id: 'a_waves_100', text: '100 волн', target: 100, stat: 'waves', reward: { coins: 200 } },
  { id: 'a_wins_10', text: '10 побед', target: 10, stat: 'wins', reward: { paws: 300 } },
  { id: 'a_games_50', text: '50 боёв', target: 50, stat: 'games', reward: { coins: 150 } },
  { id: 'a_bosses_10', text: 'Убей 10 боссов', target: 10, stat: 'bossKills', reward: { paws: 400 } }
];

app.post('/api/achievements/check', async (req, res) => {
  const { nick, stats } = req.body || {};
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  const achievements = user.achievements || [];
  let updated = false;
  let rewardPaws = 0, rewardCoins = 0;

  for (const ach of ACHIEVEMENTS) {
    if (achievements.some(a => a.id === ach.id && a.unlocked)) continue;
    const value = stats?.[ach.stat] ?? (user.stats?.[ach.stat] || 0);
    if (value >= ach.target) {
      const existing = achievements.findIndex(a => a.id === ach.id);
      const entry = { id: ach.id, text: ach.text, unlocked: true, time: Date.now() };
      if (existing >= 0) achievements[existing] = entry; else achievements.push(entry);
      if (ach.reward.paws) rewardPaws += ach.reward.paws;
      if (ach.reward.coins) rewardCoins += ach.reward.coins;
      updated = true;
      notify(nick, `🏆 Достижение: ${ach.text}`);
    }
  }
  if (updated) {
    await supabase.from('players').update({
      achievements,
      paws: (user.paws || 0) + rewardPaws,
      coins: (user.coins || 0) + rewardCoins
    }).eq('nick', nick);
  }
  const { data } = await supabase.from('players').select('*').eq('nick', nick).single();
  res.json({ ok: true, user: dbToUser(data), unlocked: updated });
});

// ============================================================
//  КАРТИНКИ
// ============================================================
app.get('/api/images', async (req, res) => {
  const { data, error } = await supabase.from('images').select('key,data_url');
  if (error) return res.status(500).json({ error: error.message });
  const images = {};
  (data || []).forEach(row => { images[row.key] = row.data_url; });
  res.json({ images });
});
app.post('/api/images/save', async (req, res) => {
  const { adminNick, key, dataUrl } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  if (!key || !dataUrl || !dataUrl.startsWith('data:image/')) return res.status(400).json({ error: 'Некорректные данные' });
  await supabase.from('images').upsert({ key, data_url: dataUrl }, { onConflict: 'key' });
  res.json({ ok: true });
});
app.post('/api/images/delete', async (req, res) => {
  const { adminNick, key } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  await supabase.from('images').delete().eq('key', key);
  res.json({ ok: true });
});

// ============================================================
//  УВЕДОМЛЕНИЯ
// ============================================================
app.get('/api/notifications/:nick', async (req, res) => {
  const { data } = await supabase.from('notifications').select('*').eq('nick', req.params.nick).order('time', { ascending: false }).limit(30);
  res.json({ notifications: (data || []).map(n => ({ text: n.text, time: new Date(n.time).getTime(), read: n.read })) });
});
app.post('/api/notifications/read', async (req, res) => {
  const { nick } = req.body || {};
  await supabase.from('notifications').update({ read: true }).eq('nick', nick);
  res.json({ ok: true });
});

// ============================================================
//  ДРУЗЬЯ / ЧАТ / РЫНОК (как раньше)
// ============================================================
app.post('/api/friends/add', async (req, res) => {
  const { nick, friendNick } = req.body || {};
  const { data: a } = await supabase.from('players').select('friends').eq('nick', nick).maybeSingle();
  const { data: b } = await supabase.from('players').select('friends').eq('nick', friendNick).maybeSingle();
  if (!a || !b) return res.status(404).json({ error: 'Не найден' });
  if (nick === friendNick) return res.status(400).json({ error: 'Нельзя себя' });
  const fa = Array.from(new Set([...(a.friends || []), friendNick]));
  const fb = Array.from(new Set([...(b.friends || []), nick]));
  await supabase.from('players').update({ friends: fa }).eq('nick', nick);
  await supabase.from('players').update({ friends: fb }).eq('nick', friendNick);
  res.json({ ok: true, friends: fa });
});
app.get('/api/friends/:nick', async (req, res) => {
  const { data } = await supabase.from('players').select('friends').eq('nick', req.params.nick).maybeSingle();
  res.json({ friends: data?.friends || [] });
});

app.post('/api/chat/send', async (req, res) => {
  const { nick, text } = req.body || {};
  if (!text || !nick) return res.status(400).json({ error: 'Пусто' });
  await supabase.from('chat').insert({ nick, text: text.slice(0, 200) });
  res.json({ ok: true });
});
app.get('/api/chat', async (req, res) => {
  const { data } = await supabase.from('chat').select('*').order('id', { ascending: false }).limit(50);
  res.json({ chat: (data || []).reverse() });
});

// === РЫНОК ===
app.get('/api/market', async (req, res) => {
  const { data } = await supabase.from('market').select('*').order('created_at', { ascending: true });
  res.json({ lots: (data || []).map(l => ({
    id: l.id, seller: l.seller, hero: l.hero,
    startPrice: l.start_price, maxPrice: l.max_price,
    bid: l.bid, bidder: l.bidder,
    commission: Math.ceil((l.bid || l.start_price) * 0.05),
    createdAt: new Date(l.created_at).getTime()
  })) });
});
app.post('/api/market/sell', async (req, res) => {
  const { nick, hero, startPrice, maxPrice } = req.body || {};
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  const key = `${hero.rarity}-${hero.index}`;
  const idx = (user.owned_heroes || []).findIndex(h => `${h.rarity}-${h.index}` === key);
  if (idx === -1) return res.status(400).json({ error: 'Герой не найден' });
  const s = Math.max(1, Math.floor(startPrice || 1));
  const m = Math.max(s, Math.floor(maxPrice || s));
  const owned = [...user.owned_heroes]; owned.splice(idx, 1);
  await supabase.from('players').update({ owned_heroes: owned }).eq('nick', nick);
  const { data } = await supabase.from('market').insert({ seller: nick, hero, start_price: s, max_price: m }).select().single();
  res.json({ ok: true, lot: data });
});
app.post('/api/market/bid', async (req, res) => {
  const { nick, lotId, amount } = req.body || {};
  const { data: lot } = await supabase.from('market').select('*').eq('id', lotId).maybeSingle();
  if (!lot) return res.status(404).json({ error: 'Лот не найден' });
  const bid = Math.floor(amount || 0);
  const minBid = (lot.bid || 0) > 0 ? lot.bid + Math.max(1, Math.ceil(lot.bid * 0.05)) : lot.start_price;
  if (bid < minBid) return res.status(400).json({ error: `Минимум ${minBid}` });
  if (bid > lot.max_price) return res.status(400).json({ error: `Максимум ${lot.max_price}` });
  if (lot.bidder && lot.bid > 0) {
    const { data: prev } = await supabase.from('players').select('paws').eq('nick', lot.bidder).maybeSingle();
    if (prev) await supabase.from('players').update({ paws: (prev.paws || 0) + lot.bid }).eq('nick', lot.bidder);
    await notify(lot.bidder, `Ставку ${lot.bid} перебили`);
  }
  if (bid >= lot.max_price) {
    const comm = Math.ceil(bid * 0.05);
    const { data: seller } = await supabase.from('players').select('paws').eq('nick', lot.seller).maybeSingle();
    if (seller) await supabase.from('players').update({ paws: (seller.paws || 0) + (bid - comm) }).eq('nick', lot.seller);
    const { data: buyer } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
    if (buyer) {
      await supabase.from('players').update({
        paws: (buyer.paws || 0) - bid,
        owned_heroes: [...(buyer.owned_heroes || []), lot.hero],
        ever_owned: [...(buyer.ever_owned || []), lot.hero]
      }).eq('nick', nick);
    }
    await supabase.from('market').delete().eq('id', lotId);
    await notify(lot.seller, `Лот ${lot.hero.rarity} продан за ${bid}`);
    await notify(nick, `Куплено ${lot.hero.rarity} за ${bid}`);
  } else {
    await supabase.from('market').update({ bid, bidder: nick }).eq('id', lotId);
    await notify(lot.seller, `Новая ставка ${bid}`);
  }
  res.json({ ok: true });
});
app.post('/api/market/buyout', async (req, res) => {
  const { nick, lotId } = req.body || {};
  const { data: lot } = await supabase.from('market').select('*').eq('id', lotId).maybeSingle();
  if (!lot) return res.status(404).json({ error: 'Лот не найден' });
  const price = lot.max_price;
  const comm = Math.ceil(price * 0.05);
  const { data: seller } = await supabase.from('players').select('paws').eq('nick', lot.seller).maybeSingle();
  if (seller) await supabase.from('players').update({ paws: (seller.paws || 0) + (price - comm) }).eq('nick', lot.seller);
  const { data: buyer } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (buyer) {
    await supabase.from('players').update({
      paws: (buyer.paws || 0) - price,
      owned_heroes: [...(buyer.owned_heroes || []), lot.hero],
      ever_owned: [...(buyer.ever_owned || []), lot.hero]
    }).eq('nick', nick);
  }
  await supabase.from('market').delete().eq('id', lotId);
  await notify(lot.seller, `Лот ${lot.hero.rarity} выкуплен за ${price}`);
  res.json({ ok: true });
});

// ============================================================
//  ЛИДЕРБОРД / АДМИНЫ / МИР / СЕЗОНЫ / ДЕВБЛОГ
// ============================================================
app.get('/api/leaderboard', async (req, res) => {
  const { data } = await supabase.from('players').select('nick,paws,is_admin').order('paws', { ascending: false }).limit(50);
  res.json({ leaders: (data || []).map(u => ({ nick: u.nick, paws: u.paws, isAdmin: u.is_admin })) });
});
app.get('/api/admins', async (req, res) => {
  const { data } = await supabase.from('players').select('nick,paws').eq('is_admin', true);
  res.json({ admins: (data || []).map(u => ({ nick: u.nick, paws: u.paws })) });
});
app.get('/api/world', async (req, res) => {
  const { data } = await supabase.from('world').select('*').eq('id', 1).maybeSingle();
  res.json({ world: data || { multiplierPaws: 1, multiplierCoins: 1, multiplierXp: 1, eventActive: false, announcement: '', currentSeason: 1 } });
});
app.get('/api/seasons', async (req, res) => {
  const { data } = await supabase.from('seasons').select('*').order('number');
  const { data: w } = await supabase.from('world').select('currentSeason').eq('id', 1).maybeSingle();
  res.json({ seasons: data || [], current: w?.currentSeason || 1 });
});
app.post('/api/seasons/add', async (req, res) => {
  const { adminNick, number, name } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  await supabase.from('seasons').insert({ number, name, author: adminNick });
  const { data } = await supabase.from('seasons').select('*').order('number');
  res.json({ ok: true, seasons: data });
});
app.get('/api/devlog', async (req, res) => {
  const { data } = await supabase.from('devlog').select('*').order('id', { ascending: false }).limit(50);
  res.json({ devlog: data || [] });
});
app.post('/api/devlog/add', async (req, res) => {
  const { adminNick, version, title, changes } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  await supabase.from('devlog').insert({ version, title, changes, author: adminNick });
  res.json({ ok: true });
});

// ============================================================
//  СКИДКИ НА КЕЙСЫ (только супер-админ!)
// ============================================================
app.get('/api/discounts', async (req, res) => {
  const { data } = await supabase.from('discounts').select('*');
  const now = Date.now();
  const active = (data || []).filter(d => !d.expires_at || new Date(d.expires_at).getTime() > now);
  res.json({ discounts: active });
});

app.post('/api/discounts/set', async (req, res) => {
  const { adminNick, caseKey, percent, hours } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  const p = Math.max(0, Math.min(90, parseInt(percent) || 0));
  const expires = hours ? new Date(Date.now() + hours * 3600000).toISOString() : null;
  await supabase.from('discounts').upsert({ case_key: caseKey, percent: p, expires_at: expires }, { onConflict: 'case_key' });
  res.json({ ok: true });
});

app.post('/api/discounts/clear', async (req, res) => {
  const { adminNick } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  await supabase.from('discounts').delete().neq('case_key', '');
  res.json({ ok: true });
});

// ============================================================
//  СУПЕР-АДМИН: ЭКСКЛЮЗИВНЫЕ ДЕЙСТВИЯ
// ============================================================
app.post('/api/super/announce', async (req, res) => {
  const { adminNick, text } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  await supabase.from('world').update({ announcement: text.slice(0, 300) }).eq('id', 1);
  await supabase.from('notifications').insert({ nick: 'ALL', text: '📢 ' + text.slice(0, 200) });
  res.json({ ok: true });
});

app.post('/api/super/event', async (req, res) => {
  const { adminNick, active } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  await supabase.from('world').update({ eventActive: !!active }).eq('id', 1);
  res.json({ ok: true });
});

app.get('/api/super/logs/:adminNick', async (req, res) => {
  if (!(await isSuperAdmin(req.params.adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  const { data } = await supabase.from('admin_log').select('*').order('time', { ascending: false }).limit(200);
  res.json({ logs: data || [] });
});

app.post('/api/super/broadcastCase', async (req, res) => {
  const { adminNick, caseKey, count } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  const { data: all } = await supabase.from('players').select('nick,cases');
  for (const p of (all || [])) {
    const cases = { ...(p.cases || {}) };
    cases[caseKey] = (cases[caseKey] || 0) + (count || 1);
    await supabase.from('players').update({ cases }).eq('nick', p.nick);
  }
  res.json({ ok: true });
});

// ============================================================
//  АДМИН (обычные админы)
// ============================================================
app.get('/api/admin/allPlayers/:adminNick', async (req, res) => {
  if (!(await isAdmin(req.params.adminNick))) return res.status(403).json({ error: 'Нет прав' });
  const { data } = await supabase.from('players').select('nick,is_admin,is_banned,paws,coins,cones,bp,owned_heroes');
  res.json({ players: (data || []).map(u => ({
    nick: u.nick, isAdmin: u.is_admin, isBanned: u.is_banned,
    paws: u.paws, coins: u.coins, cones: u.cones,
    bpLevel: u.bp?.level || 1, heroes: (u.owned_heroes || []).length
  })) });
});

app.post('/api/admin/setAdmin', async (req, res) => {
  const { adminNick, targetNick, value } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  if (targetNick === SUPER_ADMIN_NICK && !value) return res.status(400).json({ error: 'Нельзя снять' });
  await supabase.from('players').update({ is_admin: !!value }).eq('nick', targetNick);
  await logAdmin(adminNick, value ? 'GRANT_ADMIN' : 'REVOKE_ADMIN', targetNick, '');
  res.json({ ok: true });
});

app.post('/api/admin/ban', async (req, res) => {
  const { adminNick, targetNick, value } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  await supabase.from('players').update({ is_banned: !!value }).eq('nick', targetNick);
  await logAdmin(adminNick, value ? 'BAN' : 'UNBAN', targetNick, '');
  res.json({ ok: true });
});

app.post('/api/admin/give', async (req, res) => {
  const { adminNick, targetNick, paws, coins, cones, bpLevel } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  const { data: target } = await supabase.from('players').select('*').eq('nick', targetNick).maybeSingle();
  if (!target) return res.status(404).json({ error: 'Не найден' });
  const updates = {};
  if (paws) updates.paws = (target.paws || 0) + paws;
  if (coins) updates.coins = (target.coins || 0) + coins;
  if (cones) updates.cones = (target.cones || 0) + cones;
  if (bpLevel) updates.bp = { ...(target.bp || {}), level: Math.min(30, Math.max(1, bpLevel)) };
  const { data, error } = await supabase.from('players').update(updates).eq('nick', targetNick).select().single();
  if (error) return res.status(500).json({ error: error.message });
  await logAdmin(adminNick, 'GIVE', targetNick, JSON.stringify(updates));
  res.json({ ok: true, user: dbToUser(data) });
});

app.post('/api/admin/giveHero', async (req, res) => {
  const { adminNick, targetNick, rarity, index } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  const { data: target } = await supabase.from('players').select('*').eq('nick', targetNick).maybeSingle();
  if (!target) return res.status(404).json({ error: 'Не найден' });
  const key = `${rarity}-${index}`;
  const owned = [...(target.owned_heroes || [])];
  const ever = [...(target.ever_owned || [])];
  if (!owned.some(h => `${h.rarity}-${h.index}` === key)) owned.push({ rarity, index });
  if (!ever.some(h => `${h.rarity}-${h.index}` === key)) ever.push({ rarity, index });
  const { data, error } = await supabase.from('players').update({ owned_heroes: owned, ever_owned: ever }).eq('nick', targetNick).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, user: dbToUser(data) });
});

app.post('/api/admin/resetProgress', async (req, res) => {
  const { adminNick, targetNick } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  const nick = targetNick || adminNick;
  const { data, error } = await supabase.from('players').update({
    paws: 100, coins: 50, cones: 0,
    cases: { common: 1, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
    owned_heroes: [], ever_owned: [], selected_hero: null,
    hero_upgrades: {}, boosts: { dmg: 0, speed: 0 },
    bp: { level: 1, xp: 0, freeClaimed: 0, paidClaimed: 0, paid: false, freeAllUnlocked: false, paidAllUnlocked: false }
  }).eq('nick', nick).select().single();
  if (error) return res.status(500).json({ error: error.message });
  await logAdmin(adminNick, 'RESET_PROGRESS', nick, '');
  res.json({ ok: true, user: dbToUser(data) });
});

app.post('/api/admin/world', async (req, res) => {
  const { adminNick, ...updates } = req.body || {};
  if (!(await isSuperAdmin(adminNick))) return res.status(403).json({ error: 'Только супер-админ' });
  const { data } = await supabase.from('world').update(updates).eq('id', 1).select().single();
  res.json({ ok: true, world: data });
});

app.post('/api/admin/clearMarket', async (req, res) => {
  const { adminNick } = req.body || {};
  if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
  await supabase.from('market').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  res.json({ ok: true });
});

// ============================================================
//  БП
// ============================================================
app.post('/api/bp/buy', async (req, res) => {
  const { nick } = req.body || {};
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  if (user.bp?.paid) return res.status(400).json({ error: 'Уже куплен' });
  if ((user.cones || 0) < 100) return res.status(400).json({ error: 'Нужно 100 шишек' });
  const bp = { ...(user.bp || {}), paid: true };
  const { data, error } = await supabase.from('players').update({ cones: user.cones - 100, bp }).eq('nick', nick).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, user: dbToUser(data) });
});

app.post('/api/bp/claim', async (req, res) => {
  const { nick, tier, branch } = req.body || {};
  const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
  if (!user) return res.status(404).json({ error: 'Не найден' });
  const bp = { ...(user.bp || {}) };
  if (branch === 'paid') {
    if (!bp.paid) return res.status(400).json({ error: 'Не куплен' });
    bp.paidClaimed = Math.max(bp.paidClaimed || 0, tier);
  } else bp.freeClaimed = Math.max(bp.freeClaimed || 0, tier);
  const { data, error } = await supabase.from('players').update({ bp }).eq('nick', nick).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, user: dbToUser(data) });
});

// ============================================================
//  СТАРТ
// ============================================================
app.listen(PORT, () => {
  console.log(`Сервер запущен: http://localhost:${PORT}`);
  console.log(`Супер-админ: ${SUPER_ADMIN_NICK}`);
});