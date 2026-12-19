require('dotenv').config();
const express = require('express');
const bcrypt = require('bcryptjs');
const cors = require('cors');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3000;
const SUPER_ADMIN_NICK = 'Burmaldez';

// Подключение к Supabase
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_KEY;

if (!supabaseUrl || !supabaseKey) {
    console.error("ОШИБКА: Не найдены переменные SUPABASE_URL или SUPABASE_SERVICE_KEY в .env!");
}

const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false }
});

app.use(cors());
app.use(express.json({ limit: '50mb' } // Увеличил лимит для загрузки фоток
));
app.use(express.static(path.join(__dirname, 'public')));

// --- ХЕЛПЕРЫ ---
function dbToUser(row) {
    if (!row) return null;
    return {
        nick: row.nick,
        isAdmin: row.is_admin,
        isBanned: row.is_banned,
        paws: row.paws || 0,
        coins: row.coins || 0,
        cones: row.cones || 0, // Ёлки/Шишки
        cases: row.cases || { common: 0, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
        ownedHeroes: row.owned_heroes || [],
        everOwned: row.ever_owned || [],
        selectedHero: row.selected_hero || null,
        heroUpgrades: row.hero_upgrades || {},
        boosts: row.boosts || { dmg: 0, speed: 0 },
        friends: row.friends || [],
        bp: row.bp || { level: 1, xp: 0, freeClaimed: 0, paidClaimed: 0, paid: false, freeAllUnlocked: false, paidAllUnlocked: false },
        streak: row.streak || 0,
        lastDaily: row.last_daily,
        dailyClaimedToday: row.daily_claimed_today || false,
        quests: row.quests || { daily: [], weekly: [], lastDaily: null, lastWeekly: null },
        achievements: row.achievements || [],
        stats: row.stats || { kills: 0, waves: 0, wins: 0, games: 0, bossKills: 0, bossesSeen: 0 },
        pity: row.pity || { common: 0, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
        cosmetics: row.cosmetics || { owned: [], equipped: { frame: null, title: null, bg: 'default' } },
        selectedMap: row.selected_map || 'maze',
        backgrounds: row.backgrounds || [],
        activeBg: row.active_bg || 'default'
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

// --- АККАУНТЫ ---
app.post('/api/register', async (req, res) => {
    try {
        const { nick, pass } = req.body;
        if (!nick || nick.length < 2) return res.status(400).json({ error: 'Ник минимум 2 символа' });
        if (!pass || pass.length < 3) return res.status(400).json({ error: 'Пароль минимум 3 символа' });

        const { data: existing } = await supabase.from('players').select('nick').eq('nick', nick).maybeSingle();
        if (existing) return res.status(400).json({ error: 'Ник занят' });

        const hashedPass = bcrypt.hashSync(pass, 10);
        const isSuper = nick === SUPER_ADMIN_NICK;

        const { data, error } = await supabase.from('players').insert({
            nick,
            pass: hashedPass,
            is_admin: isSuper,
            paws: 120, // Стартовый капитал
            coins: 30,
            cases: { common: 1, epic: 0, legendary: 0, mythic: 0, mega: 0, godly: 0 },
            owned_heroes: [{ rarity: 'common', index: 0 }], // Рекс на старте
            selected_hero: { rarity: 'common', index: 0 }
        }).select().single();

        if (error) throw error;
        res.json({ ok: true, user: dbToUser(data) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const { nick, pass } = req.body;
        const { data, error } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
        if (error || !data) return res.status(400).json({ error: 'Игрок не найден' });
        if (data.is_banned) return res.status(403).json({ error: 'Вы забанены' });
        if (!bcrypt.compareSync(pass, data.pass)) return res.status(400).json({ error: 'Неверный пароль' });
        res.json({ ok: true, user: dbToUser(data) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/user/:nick', async (req, res) => {
    const { data } = await supabase.from('players').select('*').eq('nick', req.params.nick).maybeSingle();
    if (!data) return res.status(404).json({ error: 'Не найден' });
    res.json({ user: dbToUser(data) });
});

app.post('/api/save', async (req, res) => {
    try {
        const body = req.body;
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
        if (Array.isArray(body.backgrounds)) updates.backgrounds = body.backgrounds;
        if (body.activeBg) updates.active_bg = body.activeBg;
        if (Array.isArray(body.friends)) updates.friends = body.friends;
        if (typeof body.streak === 'number') updates.streak = body.streak;
        if (body.lastDaily) updates.last_daily = body.lastDaily;

        const { data, error } = await supabase.from('players').update(updates).eq('nick', body.nick).select().single();
        if (error) throw error;
        res.json({ ok: true, user: dbToUser(data) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/ping', (req, res) => res.json({ pong: Date.now(), db: !!supabaseUrl }));

// --- ЕЖЕДНЕВКА / КВЕСТЫ ---
app.post('/api/daily/claim', async (req, res) => {
    try {
        const { nick } = req.body;
        const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
        if (!user) return res.status(404).json({ error: 'Не найден' });

        const now = Date.now();
        const last = user.last_daily ? new Date(user.last_daily).getTime() : 0;
        const hoursSince = (now - last) / 3600000;

        if (hoursSince < 20) return res.status(400).json({ error: 'Еще рано' });

        let streak = user.streak || 0;
        if (hoursSince < 48) streak++;
        else streak = 1;

        const rewardPaws = 50 + Math.min(streak, 7) * 10;
        const rewardCoins = 20 + Math.min(streak, 7) * 5;
        let caseReward = null;
        if (streak >= 7) caseReward = 'epic';
        else if (streak >= 3) caseReward = 'common';

        const newCases = { ...user.cases };
        if (caseReward) newCases[caseReward] = (newCases[caseReward] || 0) + 1;

        const { data, error } = await supabase.from('players').update({
            paws: (user.paws || 0) + rewardPaws,
            coins: (user.coins || 0) + rewardCoins,
            cases: newCases,
            streak: streak,
            last_daily: new Date().toISOString(),
            daily_claimed_today: true
        }).eq('nick', nick).select().single();

        if (error) throw error;
        res.json({ ok: true, user: dbToUser(data), reward: { paws: rewardPaws, coins: rewardCoins, case: caseReward, streak } });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// --- РЫНОК (АУКЦИОН) ---
app.get('/api/market', async (req, res) => {
    const { data } = await supabase.from('market').select('*').order('created_at', { ascending: false });
    res.json({ lots: (data || []).map(l => ({
        id: l.id, seller: l.seller, hero: l.hero, startPrice: l.start_price, maxPrice: l.max_price,
        bid: l.bid || 0, bidder: l.bidder || '', commission: Math.ceil((l.bid || l.start_price) * 0.05),
        createdAt: new Date(l.created_at).getTime()
    })) });
});

app.post('/api/market/sell', async (req, res) => {
    try {
        const { nick, hero, startPrice, maxPrice } = req.body;
        const { data: user } = await supabase.from('players').select('*').eq('nick', nick).maybeSingle();
        if (!user) return res.status(404).json({ error: 'Не найден' });

        // Проверка героя
        const key = `${hero.rarity}-${hero.index}`;
        const idx = (user.owned_heroes || []).findIndex(h => `${h.rarity}-${h.index}` === key);
        if (idx === -1) return res.status(400).json({ error: 'Нет героя' });

        // Удаляем героя
        const newHeroes = [...user.owned_heroes];
        newHeroes.splice(idx, 1);
        await supabase.from('players').update({ owned_heroes: newHeroes }).eq('nick', nick);

        // Создаем лот
        const s = Math.max(1, Math.floor(startPrice));
        const m = Math.max(s, Math.floor(maxPrice));
        const { data, error } = await supabase.from('market').insert({
            seller: nick, hero: hero, start_price: s, max_price: m, bid: 0, bidder: null
        }).select().single();

        if (error) throw error;
        res.json({ ok: true, lot: data });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/market/bid', async (req, res) => {
    try {
        const { nick, lotId, amount } = req.body;
        const { data: lot } = await supabase.from('market').select('*').eq('id', lotId).maybeSingle();
        if (!lot) return res.status(404).json({ error: 'Лот не найден' });

        const bid = Math.floor(amount);
        const minBid = lot.bid > 0 ? lot.bid + Math.max(1, Math.ceil(lot.bid * 0.05)) : lot.start_price;

        if (bid < minBid) return res.status(400).json({ error: `Минимум ${minBid}` });
        if (bid > lot.max_price) return res.status(400).json({ error: `Максимум ${lot.max_price}` });
        if (nick === lot.seller) return res.status(400).json({ error: 'Нельзя ставку на свой лот' });

        // Проверка баланса
        const { data: buyer } = await supabase.from('players').select('paws').eq('nick', nick).maybeSingle();
        if (!buyer || buyer.paws < bid) return res.status(400).json({ error: 'Не хватает лапок' });

        // Возврат старому_bidder
        if (lot.bidder && lot.bid > 0) {
            const { data: prev } = await supabase.from('players').select('paws').eq('nick', lot.bidder).maybeSingle();
            if (prev) await supabase.from('players').update({ paws: prev.paws + lot.bid }).eq('nick', lot.bidder);
        }

        // Списываем у нового
        await supabase.from('players').update({ paws: buyer.paws - bid }).eq('nick', nick);

        if (bid >= lot.max_price) {
            // Выкуп
            const comm = Math.ceil(bid * 0.05);
            const { data: seller } = await supabase.from('players').select('paws').eq('nick', lot.seller).maybeSingle();
            if (seller) await supabase.from('players').update({ paws: seller.paws + (bid - comm) }).eq('nick', lot.seller);

            await supabase.from('players').update({
                owned_heroes: [...(buyer.owned_heroes || []), lot.hero],
                ever_owned: [...(buyer.ever_owned || []), lot.hero]
            }).eq('nick', nick);

            await supabase.from('market').delete().eq('id', lotId);
            await notify(lot.seller, `Лот выкуплен за ${bid}🐾`);
        } else {
            // Ставка
            await supabase.from('market').update({ bid, bidder: nick }).eq('id', lotId);
            await notify(lot.seller, `Новая ставка ${bid}🐾`);
        }
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// --- АДМИНКА И ПРОЧЕЕ ---
app.get('/api/admin/allPlayers/:adminNick', async (req, res) => {
    if (!(await isAdmin(req.params.adminNick))) return res.status(403).json({ error: 'Нет прав' });
    const { data } = await supabase.from('players').select('nick,is_admin,is_banned,paws,coins,cones,bp,owned_heroes');
    res.json({ players: (data || []).map(u => ({
        nick: u.nick, isAdmin: u.is_admin, isBanned: u.is_banned,
        paws: u.paws, coins: u.coins, cones: u.cones,
        bpLevel: u.bp?.level || 1, heroes: (u.owned_heroes || []).length
    })) });
});

app.post('/api/admin/give', async (req, res) => {
    const { adminNick, targetNick, paws, coins, cones, bpLevel } = req.body;
    if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
    
    const { data: target } = await supabase.from('players').select('*').eq('nick', targetNick).maybeSingle();
    if (!target) return res.status(404).json({ error: 'Цель не найдена' });

    const updates = {};
    if (paws) updates.paws = (target.paws || 0) + Number(paws);
    if (coins) updates.coins = (target.coins || 0) + Number(coins);
    if (cones) updates.cones = (target.cones || 0) + Number(cones);
    if (bpLevel) updates.bp = { ...target.bp, level: Math.min(30, Math.max(1, Number(bpLevel))) };

    const { data } = await supabase.from('players').update(updates).eq('nick', targetNick).select().single();
    res.json({ ok: true, user: dbToUser(data) });
});

app.post('/api/images/save', async (req, res) => {
    const { adminNick, key, dataUrl } = req.body;
    if (!(await isAdmin(adminNick))) return res.status(403).json({ error: 'Нет прав' });
    await supabase.from('images').upsert({ key, data_url: dataUrl }, { onConflict: 'key' });
    res.json({ ok: true });
});

app.get('/api/images', async (req, res) => {
    const { data } = await supabase.from('images').select('key,data_url');
    const images = {};
    (data || []).forEach(r => images[r.key] = r.data_url);
    res.json({ images });
});

// --- ЛОББИ ---
app.post('/api/lobby/create', async (req, res) => {
    const { nick } = req.body;
    const id = Math.random().toString(36).slice(2, 7).toUpperCase();
    const { data } = await supabase.from('lobbies').insert({
        id, host: nick, players: [{ nick, x: 80, y: 80, hp: 100 }], chat: [], started: false
    }).select().single();
    res.json({ ok: true, lobby: data });
});

app.post('/api/lobby/join', async (req, res) => {
    const { nick, id } = req.body;
    const { data: lobby } = await supabase.from('lobbies').select('*').eq('id', id).maybeSingle();
    if (!lobby) return res.status(404).json({ error: 'Лобби не найдено' });
    
    const players = [...lobby.players];
    if (!players.find(p => p.nick === nick)) players.push({ nick, x: 120, y: 80, hp: 100 });
    
    const { data } = await supabase.from('lobbies').update({ players }).eq('id', id).select().single();
    res.json({ ok: true, lobby: data });
});

app.get('/api/lobby/:id', async (req, res) => {
    const { data } = await supabase.from('lobbies').select('*').eq('id', req.params.id).maybeSingle();
    if (!data) return res.status(404).json({ error: 'Не найдено' });
    res.json({ lobby: data });
});

app.post('/api/lobby/sync', async (req, res) => {
    const { nick, id, x, y, hp } = req.body;
    const { data: lobby } = await supabase.from('lobbies').select('*').eq('id', id).maybeSingle();
    if (!lobby) return res.status(404).json({ error: 'Не найдено' });
    
    const players = lobby.players.map(p => p.nick === nick ? { ...p, x, y, hp } : p);
    await supabase.from('lobbies').update({ players }).eq('id', id);
    res.json({ ok: true, players });
});

app.post('/api/lobby/chat', async (req, res) => {
    const { nick, id, text } = req.body;
    const { data: lobby } = await supabase.from('lobbies').select('*').eq('id', id).maybeSingle();
    if (!lobby) return res.status(404).json({ error: 'Не найдено' });
    
    const chat = [...lobby.chat, { nick, text, time: Date.now() }].slice(-50);
    await supabase.from('lobbies').update({ chat }).eq('id', id);
    res.json({ ok: true });
});

app.post('/api/lobby/start', async (req, res) => {
    const { nick, id } = req.body;
    const { data: lobby } = await supabase.from('lobbies').select('*').eq('id', id).maybeSingle();
    if (!lobby || lobby.host !== nick) return res.status(403).json({ error: 'Только хост' });
    await supabase.from('lobbies').update({ started: true }).eq('id', id);
    res.json({ ok: true });
});

// --- ЛИДЕРБОРД ---
app.get('/api/leaderboard', async (req, res) => {
    const { data } = await supabase.from('players').select('nick,paws,is_admin').order('paws', { ascending: false }).limit(50);
    res.json({ leaders: (data || []).map(u => ({ nick: u.nick, paws: u.paws, isAdmin: u.is_admin })) });
});

// --- ДРУЗЬЯ ---
app.post('/api/friends/add', async (req, res) => {
    const { nick, friendNick } = req.body;
    const { data: a } = await supabase.from('players').select('friends').eq('nick', nick).maybeSingle();
    const { data: b } = await supabase.from('players').select('friends').eq('nick', friendNick).maybeSingle();
    if (!a || !b) return res.status(404).json({ error: 'Игрок не найден' });
    
    const fa = Array.from(new Set([...(a.friends || []), friendNick]));
    const fb = Array.from(new Set([...(b.friends || []), nick]));
    
    await supabase.from('players').update({ friends: fa }).eq('nick', nick);
    await supabase.from('players').update({ friends: fb }).eq('nick', friendNick);
    res.json({ ok: true });
});

app.get('/api/friends/:nick', async (req, res) => {
    const { data } = await supabase.from('players').select('friends').eq('nick', req.params.nick).maybeSingle();
    res.json({ friends: data?.friends || [] });
});

// --- ЗАПУСК ---
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Super Admin: ${SUPER_ADMIN_NICK}`);
});