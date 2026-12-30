import { extractRequirements } from './battle.js';
import { checkMain, recognizeMain } from './main-effects.js';
import { rideCommands, rideDeck, rideRegions, resolveRideDeck, printedList } from './rides.js';
import { markerRules, registerMarkers } from './markers.js';
import { rankCards, searchKeys, normalize } from './search.js';
import { globalSoul } from './recognition.js';
import { cardId, sameName, createIdentities, useIdentities, referenceList, mapReferences, describeRef } from './identity.js';
import { printedLinks, climaxIcons, printedCards, searchOnline, cachedHandCard, cachedFamily, cachedStats } from './online.js';
import { cardVersions } from './card-versions.js';
import { openDecks } from './decks.js';
import { updateSettings, forgetSettings, status, draft, stockEvent, testConnection } from './llm.js';
import { cardEvents, stagedOnly, isStandbyStand } from './events.js';
import { fixedDamageEvents, migrateDamage, migrateStand, migrateRequirements } from './migration.js';
import { withFaces } from './reveal.js';
import { template, operations } from './zones.js';
import { storedAbility, programNeeds, validateProgram } from './actions.js';
import { migrateAbilities } from './migration.js';
import { buildActor } from './planner.js';
import { checkPrintedChoices, peekHint, recognize } from './recognition.js';
import { selectionFor } from './selection.js';
import { solve } from './engine.js';
import { battleDamageShield, greatPerformanceSource, zoneNames } from './battle.js';
import { db, start } from "./storage.js";
const deckPath = "";
db.exec("CREATE TABLE IF NOT EXISTS cards (\n  code TEXT PRIMARY KEY COLLATE NOCASE,\n  name TEXT NOT NULL,\n  type TEXT NOT NULL DEFAULT '角色卡' CHECK(type IN ('角色卡','事件卡')),\n  aliases TEXT NOT NULL DEFAULT '',\n  soul INTEGER NOT NULL CHECK (soul BETWEEN 0 AND 6),\n  level INTEGER CHECK(level>=0),\n  power INTEGER CHECK(power>=0),\n  effect TEXT NOT NULL DEFAULT '',\n  source TEXT NOT NULL DEFAULT '',\n  icons TEXT NOT NULL DEFAULT '',\n  events TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(events)),\n  configured INTEGER NOT NULL CHECK (configured IN (0, 1))\n) STRICT;\nCREATE TABLE IF NOT EXISTS card_versions (\n  code TEXT PRIMARY KEY COLLATE NOCASE,\n  card_code TEXT NOT NULL REFERENCES cards(code) ON UPDATE CASCADE ON DELETE CASCADE\n) STRICT;\nCREATE INDEX IF NOT EXISTS card_versions_card ON card_versions(card_code);\n");
const columns = db.prepare('PRAGMA table_info(cards)').all();
if (!columns.some((c)=>c.name === 'main_program')) db.exec('ALTER TABLE cards ADD COLUMN main_program TEXT CHECK(main_program IS NULL OR json_valid(main_program))');
if (!columns.some((c)=>c.name === 'icons')) db.exec("ALTER TABLE cards ADD COLUMN icons TEXT NOT NULL DEFAULT ''");
const html = new URL('./index.html', import.meta.url);
if (!columns.some((c)=>c.name === 'events')) db.exec("ALTER TABLE cards ADD COLUMN events TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(events))");
if (!columns.some((c)=>c.name === 'type')) db.exec("ALTER TABLE cards ADD COLUMN type TEXT NOT NULL DEFAULT '角色卡' CHECK(type IN ('角色卡','事件卡'))");
if (!columns.some((c)=>c.name === 'level')) db.exec('ALTER TABLE cards ADD COLUMN level INTEGER CHECK(level>=0)');
if (!columns.some((c)=>c.name === 'power')) db.exec('ALTER TABLE cards ADD COLUMN power INTEGER CHECK(power>=0)');
if (!columns.some((c)=>c.name === 'traits')) db.exec("ALTER TABLE cards ADD COLUMN traits TEXT CHECK(traits IS NULL OR json_type(traits)='array')");
migrateDamage(db);
migrateStand(db);
migrateRequirements(db);
migrateAbilities(db);
const decks = openDecks(db, deckPath);
db.exec(`CREATE TABLE IF NOT EXISTS cx_cards(
  code TEXT PRIMARY KEY,name TEXT NOT NULL,effect TEXT NOT NULL,icons TEXT NOT NULL,
  UNIQUE(name,effect,icons));
CREATE TABLE IF NOT EXISTS cx_versions(
  code TEXT PRIMARY KEY,card_code TEXT NOT NULL REFERENCES cx_cards(code));`);
const cxList = db.prepare('SELECT * FROM cx_cards ORDER BY code');
const cxFind = db.prepare('SELECT c.* FROM cx_cards c JOIN cx_versions v ON c.code=v.card_code WHERE v.code=?');
function localCx(row) {
    const versions = db.prepare('SELECT code FROM cx_versions WHERE card_code=? ORDER BY code').all(row.code).map((v)=>String(v.code));
    return {
        ...row,
        type: '高潮卡',
        versions,
        soul: 0,
        aliases: '',
        events: '[]',
        configured: 0,
        source: 'https://www.uclimax.top/search/ws'
    };
}
const versions = cardVersions(db);
await versions.migrate();
const statsUpdate = db.prepare('UPDATE cards SET level=coalesce(level,?),power=coalesce(power,?),traits=coalesce(traits,?) WHERE code=?');
for (const row of db.prepare('SELECT code FROM cards WHERE level IS NULL OR power IS NULL OR traits IS NULL').all()){
    const stats = await cachedStats(String(row.code));
    statsUpdate.run(stats.level ?? null, stats.power ?? null, stats.traits ? JSON.stringify(stats.traits) : null, row.code);
}
const upsert = db.prepare(`INSERT INTO cards (code,name,aliases,soul,effect,source,configured,icons,events,type,level,power,traits) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(code) DO UPDATE SET name=excluded.name, aliases=excluded.aliases,
  soul=excluded.soul, effect=excluded.effect, source=excluded.source,
  configured=excluded.configured, icons=excluded.icons, events=excluded.events,type=excluded.type,
  level=excluded.level,power=excluded.power,traits=excluded.traits`);
const list = db.prepare('SELECT * FROM cards ORDER BY name,code');
const find = db.prepare('SELECT * FROM cards WHERE code = ?');
const nameIndex = db.prepare('SELECT code,name,type,aliases FROM cards');
const codeLinks = db.prepare('SELECT code,card_code FROM card_versions');
const cardIds = await printedCards();
function climaxBonus(input) {
    if (!input || input === '无') return 0;
    const ref = describeRef(input, '高潮卡');
    const exact = cardIds.get(input.normalize('NFKC').trim().toUpperCase());
    if (exact?.type === '高潮卡') return globalSoul(exact.effect);
    const values = new Set((ref.codes ?? []).map((code)=>cardIds.get(code)).filter(Boolean).map((c)=>globalSoul(c.effect)));
    if (values.size === 1) return [
        ...values
    ][0];
    if (values.size > 1) throw Error('同名高潮的魂加成不同，请填写具体卡号。');
    const row = cxFind.get(ref.code ?? input);
    return row ? globalSoul(String(row.effect)) : 0;
}
function refreshIdentity() {
    const rows = nameIndex.all();
    useIdentities(createIdentities(cardIds.values(), rows, codeLinks.all()));
}
refreshIdentity();
db.exec('BEGIN IMMEDIATE');
try {
    const updateRefs = db.prepare('UPDATE cards SET events=? WHERE code=?');
    for (const original of list.all()){
        const events = JSON.parse(String(original.events));
        const linked = mapReferences(events);
        for (const row of linked){
            if (row.gate === '攻击取消' && row.limitPerTurn && row.actions?.some((a)=>a.op === 'reveal') && /此卡造成的伤害被取消时/.test(String(original.effect)) && recognize(String(original.effect), String(original.type))?.some((r)=>r.gate === '此卡伤害取消')) row.gate = '此卡伤害取消';
            const text = row.condition ?? '';
            if (!/前列(?:没有|无|不存在)其他角色/.test(text)) continue;
            const parsed = mapReferences(extractRequirements(text));
            const req = row.requirements ??= [];
            for (const r of parsed){
                if (r.kind === '前列无其他角色' && !req.some((v)=>v.kind === r.kind)) req.push(r);
                if (r.kind === '区域卡名' && r.zone === '舞台' && !req.some((v)=>v.kind === r.kind && v.zone === r.zone)) req.push(r);
            }
            row.requirements = req;
        }
        for (const row of linked){
            if (!row.actions?.some((a)=>a.op === 'countZone') || row.requirements?.some((r)=>r.kind === '其他角色特征')) continue;
            const threshold = extractRequirements(row.condition ?? '').find((r)=>r.kind === '其他角色特征');
            if (threshold) row.requirements = [
                ...row.requirements ?? [],
                threshold
            ];
        }
        if (JSON.stringify(linked) === JSON.stringify(events)) continue;
        const confirmed = cardEvents(linked, String(original.type));
        updateRefs.run(JSON.stringify(confirmed.map(storedAbility)), original.code);
    }
    db.exec('COMMIT');
} catch (e) {
    db.exec('ROLLBACK');
    throw e;
}
function preview(card) {
    const data = card;
    const effect = data.effect ?? '';
    const local = data.type === '高潮卡' ? undefined : recognize(effect, data.type);
    const detected = local && cardEvents(local, data.type);
    const raw = card.events;
    const rows = typeof raw === 'string' ? cardEvents(JSON.parse(raw), data.type) : undefined;
    const traits = card.traits;
    const main = readMain(card, effect);
    return {
        ...card,
        main,
        markerRules: markerRules(effect),
        traits: typeof traits === 'string' ? JSON.parse(traits) : traits,
        cardRefs: referenceList(rows?.length ? rows : detected ?? []),
        events: rows ? JSON.stringify(rows) : raw,
        abilities: rows?.map(storedAbility),
        detected,
        hint: !detected && data.type !== '高潮卡' ? peekHint(effect) : undefined
    };
}
function integer(value, min, max, label) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        throw new Error(`${label}须为 ${min} 至 ${max} 的整数。`);
    }
    return value;
}
function field(value, max, required = false) {
    if (typeof value !== 'string' || value.length > max || required && !value.trim()) {
        throw Error('请检查卡牌文本字段。');
    }
    return value.trim();
}
function readMain(row, raw) {
    return row?.main_program != null ? checkMain(JSON.parse(row.main_program)) : recognizeMain(raw);
}
function resolveMarkers(host, markers, hostCode, answers = {}) {
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) throw Error('请核对主阶段的选择记录。');
    const holder = find.get(versions.resolve(hostCode));
    const traits = holder?.traits != null ? JSON.parse(String(holder.traits)) : cardIds.get(hostCode.toUpperCase())?.traits ?? [];
    return registerMarkers(host, markers, (code)=>{
        const printed = cardIds.get(code);
        const row = find.get(versions.resolve(code)) ?? cxFind.get(code);
        if (printed) return {
            ...printed,
            main: readMain(row?.configured ? row : undefined, printed.effect)
        };
        if (row) return {
            main: readMain(row.configured ? row : undefined, String(row.effect)),
            name: String(row.name),
            effect: String(row.effect),
            code,
            type: String(row.type ?? '高潮卡')
        };
    }, traits, readMain(holder, String(holder?.effect ?? cardIds.get(hostCode.toUpperCase())?.effect ?? '')), answers);
}
import { recommend } from './planner.js';
import { SearchSession } from './stages.js';
const session = new SearchSession();
function backgroundSolve(res, preview, state, actors, events, steps, pool, levels, id, battle) {
    const started = performance.now();
    session.begin(preview ? 450 : 25000);
    const answer = recommend(state, actors, events, steps, pool, levels, id, battle, session);
    const search = {
        ms: Math.round(performance.now() - started),
        work: session.work,
        hits: session.hits,
        skipped: session.skipped
    };
    return {
        ...answer,
        search,
        refine: preview && !answer.exact && !answer.fixedContinuation
    };
}
async function route(path, inputData) {
    const req = {
        url: path,
        method: inputData === undefined ? 'GET' : 'POST',
        headers: {
            'content-type': 'application/json'
        }
    };
    const body = async ()=>inputData, res = {};
    const url = new URL(req.url || '/', 'http://localhost');
    const send = (data, status = 200)=>{
        if (data && typeof data === 'object' && 'items' in data && Array.isArray(data.items)) data = {
            ...data,
            items: data.items.map((c)=>({
                    ...c,
                    nameCode: cardId(c.code, c.type)
                }))
        };
        if (status >= 400) throw Error(data.error);
        return data;
    };
    try {
        if (url.pathname === '/api/markers' && req.method === 'POST') {
            const input = await body(req);
            return send(resolveMarkers(field(input.name, 160, true), input.markers, field(input.code, 60), input.answers));
        }
        if (url.pathname === '/api/card-references' && req.method === 'POST') {
            if (!req.headers['content-type']?.startsWith('application/json')) throw Error('请使用 JSON 格式。');
            const input = await body(req);
            if (input.rows !== undefined) {
                if (!Array.isArray(input.rows) || input.rows.length > 12) throw Error('请核对卡名引用条数。');
                const names = referenceList(cardEvents(input.rows, input.type));
                return send(names);
            }
            if (!Array.isArray(input.names) || input.names.length > 160) throw Error('一次最多核对 160 个卡名。');
            return send(input.names.map((n)=>{
                const name = field(n, 160, true);
                if (input.zone === '高潮区') return {
                    ...describeRef(name, '高潮卡'),
                    soulBonus: climaxBonus(name)
                };
                return describeRef(name);
            }));
        }
        if (url.pathname.startsWith('/api/llm/') || url.pathname === '/api/abilities') {
            if (req.method === 'GET' && url.pathname === '/api/llm/settings') return send(status());
            if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) return send({
                error: '请求类型错误'
            }, 400);
            const input = await body(req);
            if (url.pathname === '/api/llm/test') return send(await testConnection());
            if (url.pathname === '/api/llm/settings') {
                if (input.clear === true) await forgetSettings();
                else await updateSettings({
                    base: field(input.base, 500, true),
                    model: field(input.model, 160, true),
                    key: field(input.key, 2048, true),
                    remember: input.remember === true
                });
                return send(status());
            }
            if (url.pathname === '/api/abilities') {
                if (input.events?.some?.((e)=>e.actions)) for (const e of input.events)validateProgram(e.actions);
                if (input.template !== undefined) {
                    if (!operations.includes(input.template)) throw Error('未知区域模板。');
                    return send({
                        actions: template(input.template, integer(input.count, 1, 10, '模板张数'))
                    });
                }
                const rows = cardEvents(input.events, input.type);
                return send({
                    abilities: rows.map(storedAbility),
                    events: rows,
                    cardRefs: referenceList(rows)
                });
            }
            if (url.pathname === '/api/llm/draft') {
                const result = await draft({
                    type: input.type === '事件卡' ? '事件卡' : '角色卡',
                    code: field(input.code, 60, true),
                    name: field(input.name, 160, true),
                    effect: field(input.effect, 3000, true),
                    soul: integer(input.soul, 0, 6, '基础魂值')
                });
                const rows = cardEvents(result.events, input.type);
                return send({
                    ...result,
                    main: checkMain('main' in result ? result.main : recognizeMain(input.effect)),
                    markerRules: markerRules(input.effect),
                    events: rows,
                    abilities: rows.map(storedAbility),
                    cardRefs: referenceList(rows)
                });
            }
        }
        if (url.pathname === '/api/decks' && req.method === 'GET') return send(decks.list());
        if (url.pathname === '/api/deck') {
            if (req.method === 'GET') {
                return send(await decks.current());
            }
            if (req.method === 'POST' && req.headers['content-type']?.startsWith('application/json')) {
                const input = await body(req);
                if (input.clear === true) {
                    decks.clear();
                    return send(null);
                }
                if (input.select !== undefined) return send(await decks.select(integer(input.select, 1, Number.MAX_SAFE_INTEGER, '卡组编号')));
                if (input.rename !== undefined) {
                    decks.rename(integer(input.rename, 1, Number.MAX_SAFE_INTEGER, '卡组编号'), field(input.name, 120, true));
                    return send(decks.list());
                }
                if (input.delete !== undefined) {
                    decks.delete(integer(input.delete, 1, Number.MAX_SAFE_INTEGER, '卡组编号'));
                    return send(decks.list());
                }
                return send(await decks.save(field(input.name ?? '未命名卡组', 120, true), field(input.text, 12000, true)));
            }
        }
        if (req.method === 'POST' && url.pathname === '/api/cx') {
            const input = await body(req);
            const family = await cachedFamily(field(input.code, 60, true));
            const row = family && (await printedCards()).get(family.code.toUpperCase());
            if (!family || !row || row.type !== '高潮卡' || !row.effect.trim()) throw Error('无法核对高潮卡资料。');
            const icons = climaxIcons(row.effect, row.triggers);
            db.exec('BEGIN IMMEDIATE');
            try {
                db.prepare('INSERT OR IGNORE INTO cx_cards VALUES(?,?,?,?)').run(row.code, row.name, row.effect, icons);
                const saved = db.prepare('SELECT code FROM cx_cards WHERE name=? AND effect=? AND icons=?').get(row.name, row.effect, icons);
                if (!saved) throw Error('卡号已有不同资料，请核对卡面。');
                const bind = db.prepare('INSERT OR IGNORE INTO cx_versions VALUES(?,?)');
                for (const code of family.versions){
                    bind.run(code, saved.code);
                    if (cxFind.get(code)?.code !== saved.code) throw Error('卡号已关联其他高潮卡。');
                }
                db.exec('COMMIT');
            } catch (error) {
                db.exec('ROLLBACK');
                throw error;
            }
            return send(localCx(cxFind.get(row.code)));
        }
        if (req.method === 'GET' && url.pathname === '/api/online') {
            const q = field(url.searchParams.get('q'), 160, true);
            const matches = await searchOnline(q);
            const result = [];
            for (const card of matches){
                if (card.type === '高潮卡') {
                    const saved = cxFind.get(card.code);
                    if (saved) {
                        if (card.exactCode) result.push({
                            ...localCx(saved),
                            exactCode: true
                        });
                        continue;
                    }
                }
                const local = find.get(card.code);
                if (!local) result.push(preview(card));
                else if (card.exactCode) {
                    await versions.rememberCode(card.code);
                    result.push(preview({
                        ...local,
                        versions: versions.list(card.code),
                        exactCode: true,
                        approximate: false,
                        phonetic: false
                    }));
                }
            }
            return send(result);
        }
        if (req.method === 'GET' && url.pathname === '/api/opponents') {
            const q = field(url.searchParams.get('q'), 160, true);
            const local = rankCards(list.all().filter((c)=>c.type === '角色卡').map((c)=>({
                    ...c,
                    keys: searchKeys(String(c.code), String(c.name), String(c.aliases))
                })), q, 20);
            const opponent = (c)=>({
                    code: c.code,
                    name: c.name,
                    level: c.level,
                    power: c.power,
                    battleShield: battleDamageShield(String(c.effect ?? '')),
                    greatPerformanceSource: greatPerformanceSource(String(c.effect ?? ''))
                });
            if (local.some((c)=>c.exactCode)) return send(local.map(opponent));
            const remote = await searchOnline(q).catch(()=>[]);
            const matched = new Map();
            for (const c of [
                ...local,
                ...remote.filter((c)=>c.type === '角色卡')
            ]){
                const code = String(c.code);
                if (!matched.has(code)) matched.set(code, opponent(c));
            }
            return send([
                ...matched.values()
            ].slice(0, 30));
        }
        if (req.method === 'GET' && url.pathname === '/api/cards') {
            const q = url.searchParams.get('q')?.trim() || '';
            const cxMatch = q && cxFind.get(q.normalize('NFKC').toUpperCase());
            if (cxMatch) return send([
                {
                    ...localCx(cxMatch),
                    exactCode: true
                }
            ]);
            let exact = versions.exactSearch(q);
            if (!exact && /\d/.test(q) && /^[\p{L}\p{N}/\-\s]+$/u.test(q)) {
                const family = await cachedFamily(q);
                if (family) {
                    exact = find.get(family.code);
                    if (exact) await versions.rememberCode(family.code);
                }
            }
            if (exact) return send([
                preview({
                    ...exact,
                    versions: versions.list(String(exact.code)),
                    exactCode: true,
                    approximate: false,
                    phonetic: false
                })
            ]);
            const rows = list.all().map((card)=>{
                const codes = versions.list(String(card.code));
                const keys = searchKeys(String(card.code), String(card.name), card.type === '事件卡' ? String(card.aliases) + ',事件卡' : String(card.aliases));
                keys.literal.push(...codes.slice(1).map(normalize));
                return {
                    ...card,
                    versions: codes,
                    keys
                };
            });
            for (const row of cxList.all()){
                const c = localCx(row);
                if (q && c.versions.some((code)=>normalize(code) === normalize(q))) return send([
                    {
                        ...c,
                        exactCode: true
                    }
                ]);
                const keys = searchKeys(c.code, c.name, 'CX,潮卡,高潮卡');
                keys.literal.push(...c.versions.map(normalize));
                rows.push({
                    ...c,
                    keys
                });
            }
            return send(rankCards(rows, q, 30).map(preview));
        }
        if (req.method === 'POST' && url.pathname === '/api/cards') {
            const input = await body(req);
            const code = await versions.canonical(field(input.code, 60, true));
            const name = field(input.name, 160, true);
            const type = input.type ?? '角色卡';
            if (![
                '事件卡',
                '角色卡'
            ].includes(type)) throw Error('请选择正确的卡片类型。');
            const previous = find.get(code);
            if (previous && previous.type !== type) throw Error('卡号已存在，不能覆盖为其他卡片类型。');
            const old = fixedDamageEvents(input.before ?? [], input.after ?? [], input.requirement ?? '');
            if (old.length && input.events?.length) throw Error('不可同时提交旧版追加伤害和结构化效果。');
            const events = cardEvents(old.length ? old : input.events ?? [], type);
            const main = checkMain(input.main ?? recognizeMain(field(input.effect, 3000)));
            if (type === '事件卡' && main.some((a)=>a.timing !== '成为指示物时' || a.listener !== '自身')) throw Error('事件卡只可登记自身成为指示物时的触发。');
            if (input.configured === true) checkPrintedChoices(field(input.effect, 3000), type, events);
            if (type === '事件卡') {
                if (input.soul !== 0) throw Error('事件卡没有普通攻击或攻击前后追加伤害。');
                if (input.configured === true && !main.length && !events.length && !markerRules(field(input.effect, 3000)).grant) throw Error('请先配置至少一条可计算的使用时效果。');
                const detected = stockEvent(field(input.effect, 3000));
                if (detected && input.configured === true && (events.length !== 1 || events[0].kind !== detected.kind || events[0].repeat !== 1 || events[0].when !== '始终')) throw Error('请核对原文，使用时应结算一次' + detected.kind + '。');
            }
            if (events.length && input.configured !== true) throw Error('请核对并确认效果配置。');
            const stats = await cachedStats(code);
            const cardLevel = input.level == null || input.level === '' ? previous?.level ?? stats.level ?? null : integer(input.level, 0, 99, '卡片等级');
            const power = input.power == null || input.power === '' ? previous?.power ?? stats.power ?? null : integer(input.power, 0, 1000000, '基础战斗力');
            let traits = previous?.traits ?? (stats.traits ? JSON.stringify(stats.traits) : null);
            if (type !== '角色卡') traits = '[]';
            else if (input.traits != null) {
                if (!Array.isArray(input.traits) || input.traits.length > 12) throw Error('请填写最多 12 个角色特征。');
                traits = JSON.stringify([
                    ...new Set(input.traits.map((t)=>field(t, 100, true)))
                ]);
            }
            upsert.run(code, name, field(input.aliases, 240), integer(input.soul, 0, 6, '基础魂值'), field(input.effect, 3000), field(input.source, 500), Number(input.configured === true), field(input.icons ?? '', 100), JSON.stringify(events.map(storedAbility)), type, cardLevel, power, traits);
            db.prepare('UPDATE cards SET main_program=? WHERE code=?').run(JSON.stringify(main), code);
            await versions.rememberCode(code);
            refreshIdentity();
            return send({
                code,
                cardRefs: referenceList(events)
            });
        }
        if (req.method === 'POST' && url.pathname === '/api/solve') {
            const input = await body(req);
            const deck = integer(input.deck, 1, 50, '牌库张数');
            const room = integer(input.room, 0, 50, '控室张数');
            const level = integer(input.level, 0, 3, '等级');
            const clock = integer(input.clock, 0, 6, '时计');
            const cx = integer(input.cx, 0, deck, '牌库 CX');
            const roomCx = integer(input.roomCx, 0, room, '控室 CX');
            const clockCx = integer(input.clockCx ?? 0, 0, clock, '时计 CX');
            if (deck + room + level + clock > 50 || cx + roomCx + clockCx > 8) throw new Error('请检查总牌数和 CX 数量。');
            const actions = [
                ...input.events ?? []
            ];
            const stock = integer(input.stock ?? 0, 0, 50, '库存');
            const stockCx = integer(input.stockCx ?? 0, 0, stock, '库存 CX');
            if (deck + room + level + clock + stock > 50 || cx + roomCx + clockCx + stockCx > 8) throw Error('包含库存后总张数超过 50 或 CX 超过 8。');
            if (!Array.isArray(input.cards) || !input.cards.length && !actions.length) {
                throw new Error('请至少选择一张攻击卡或添加一个事件。');
            }
            const t = input.triggers;
            if (t && (!Array.isArray(t.counts) || !Array.isArray(t.known))) throw Error('请核对我方触发张数和已知牌顶。');
            let pool = t ? {
                counts: t.counts,
                known: t.known
            } : undefined;
            let opponents;
            if (input.opponents !== undefined) {
                if (!Array.isArray(input.opponents) || input.opponents.length !== 3) throw Error('请录入对手三个前列位置。');
                opponents = input.opponents.map((r)=>r === null ? null : {
                        name: field(r.name ?? '', 160),
                        level: integer(r.level, 0, 99, '对手角色等级'),
                        power: r.power == null ? null : integer(r.power, 0, 1000000, '对手当前战斗力'),
                        reversed: r.reversed === true,
                        battleAutoDamageImmune: r.battleAutoDamageImmune === true,
                        greatPerformance: r.greatPerformance === true
                    });
            }
            let own;
            if (input.ownBattle !== undefined) {
                const o = input.ownBattle;
                const optionalCount = (v, max, label)=>v == null ? undefined : integer(v, 0, max, label);
                if (!o || !Array.isArray(o.zones) || o.zones.length > 350 || !Array.isArray(o.completeZones) || o.completeZones.some((z)=>!zoneNames.includes(z)) || !Array.isArray(o.otherFront) || o.otherFront.length > 3) throw Error('请核对己方战局区域登记。');
                const zones = o.zones.map((r)=>{
                    if (!zoneNames.includes(r.zone)) throw Error('未知己方区域。');
                    const inputName = field(r.code ?? r.name, 160, true);
                    const name = cardId(inputName);
                    const printed = r.zone === '思出区' ? cardIds.get(inputName.normalize('NFKC').toUpperCase()) ?? cardIds.get(name.toUpperCase()) : undefined;
                    const links = printed ? printedLinks(printed) : [];
                    return {
                        zone: r.zone,
                        name,
                        ...printed ? {
                            links
                        } : {},
                        n: integer(r.n, 1, 50, '已知卡片张数')
                    };
                });
                own = {
                    level: optionalCount(o.level, 3, '己方等级'),
                    clock: optionalCount(o.clock, 6, '己方时计'),
                    hand: optionalCount(o.hand, 50, '己方手牌'),
                    stock: optionalCount(o.stock, 50, '己方库存'),
                    cx: o.cx == null ? undefined : cardId(field(o.cx, 160), '高潮卡'),
                    zones,
                    completeZones: o.completeZones,
                    otherFront: o.otherFront.map((x)=>cardId(field(x, 160), '角色卡')),
                    frontComplete: o.frontComplete === true
                };
                if (own.hand === undefined && own.completeZones?.includes('手牌')) own.hand = zones.filter((r)=>r.zone === '手牌').reduce((n, r)=>n + r.n, 0);
                if (own.cx === undefined && own.completeZones?.includes('高潮区')) own.cx = zones.find((r)=>r.zone === '高潮区')?.name ?? '';
                for (const [zone, total] of [
                    [
                        '手牌',
                        own.hand
                    ],
                    [
                        '库存',
                        own.stock
                    ],
                    [
                        '时计',
                        own.clock
                    ]
                ]){
                    const n = zones.filter((r)=>r.zone === zone).reduce((sum, r)=>sum + r.n, 0);
                    if (total !== undefined && (n > total || own.completeZones?.includes(zone) && n !== total)) throw Error('己方' + zone + '登记数量与实际张数不符。');
                }
                if (zones.filter((r)=>r.zone === '高潮区').reduce((n, r)=>n + r.n, 0) > 1) throw Error('高潮区仅允许登记一张卡。');
            }
            const reveals = [];
            for (const a of actions.flatMap((a)=>a.options ?? [
                    a
                ]))if (a?.actions && programNeeds(validateProgram(a.actions)).self) reveals.push(a);
            let staged = false;
            const namedMemory = own?.zones?.filter((r)=>r.zone === '思出区' && [
                    '一人前の郵便屋になるために',
                    '“私の罪滅ぼし”小詠'
                ].some((name)=>sameName(name, r.name))).reduce((n, r)=>n + r.n, 0) ?? 0;
            const memory = own?.completeZones?.includes('思出区') ? namedMemory : Math.max(integer(input.memory ?? 0, 0, 50, '我方指定思出张数'), namedMemory);
            if (input.hands !== undefined && (!input.hands || typeof input.hands !== 'object' || Array.isArray(input.hands) || Object.keys(input.hands).some((k)=>![
                    'self',
                    'opponent'
                ].includes(k)))) throw Error('手牌持有方无效。');
            const hands = {};
            for (const side of [
                'self',
                'opponent'
            ]){
                const data = input.hands?.[side];
                if (!data) continue;
                if (!Array.isArray(data.cards) || data.cards.length > 50 || typeof data.complete !== 'boolean') throw Error('请核对公开用手牌明细。');
                const cards = [];
                for (const entry of data.cards){
                    if (!entry) throw Error('手牌候选牌缺少卡号或卡面资料。');
                    if (typeof entry === 'string') {
                        const code = field(entry, 60, true);
                        const local = find.get(versions.resolve(code));
                        if (!local || local.level == null || local.traits == null) {
                            const c = await cachedHandCard(code);
                            if (c && Number.isInteger(c.level)) {
                                cards.push(c);
                                continue;
                            }
                        }
                        if (!local || local.level == null) throw Error('卡号 ' + code + ' 缺少本地手牌资料，可改用手动登记。');
                        cards.push({
                            code: String(local.code),
                            type: String(local.type),
                            name: String(local.name),
                            level: Number(local.level),
                            soul: Number(local.soul),
                            traits: JSON.parse(String(local.traits ?? '[]'))
                        });
                    } else {
                        const type = field(entry.type, 12, true), name = field(entry.name, 160, true);
                        if (![
                            '高潮卡',
                            '角色卡',
                            '事件卡'
                        ].includes(type) || !Array.isArray(entry.traits) || entry.traits.length > 12) throw Error('请核对手牌卡种和特征。');
                        const level = type === '高潮卡' ? 0 : integer(entry.level, 0, 9, '手牌等级');
                        const soul = type === '角色卡' ? integer(entry.soul, 0, 6, '手牌基础魂') : 0;
                        const traits = entry.traits.map((s)=>field(s, 100, true));
                        cards.push({
                            code: '手填' + (cards.length + 1),
                            type,
                            name,
                            level,
                            soul,
                            traits
                        });
                    }
                }
                const owner = side === 'self' ? '己方' : '对手';
                const total = side === 'self' ? own?.hand : data.total == null ? undefined : integer(data.total, 0, 50, '对手手牌张数');
                if (total !== undefined && (cards.length > total || data.complete && cards.length !== total)) throw Error(owner + '公开候选张数与手牌总数不符。');
                hands[side] = {
                    cards,
                    complete: data.complete || total === cards.length
                };
                if (side === 'self' && own) {
                    if (data.complete) own.hand ??= cards.length;
                    const registered = own.zones?.filter((z)=>z.zone === '手牌') ?? [];
                    if (!registered.length) {
                        own.zones = [
                            ...own.zones ?? [],
                            ...cards.map((c)=>({
                                    zone: '手牌',
                                    name: c.code.startsWith('手填') ? c.name : c.code,
                                    n: 1
                                }))
                        ];
                        if (hands[side]?.complete && !own.completeZones?.includes('手牌')) own.completeZones = [
                            ...own.completeZones ?? [],
                            '手牌'
                        ];
                    }
                }
            }
            const initial = {
                ...Object.keys(hands).length ? {
                    hands
                } : {},
                deck,
                room,
                cx,
                roomCx,
                stock,
                stockCx,
                memory,
                top: 0,
                bottom: 0,
                clock: level * 7 + clock,
                clockCards: '1'.repeat(clockCx) + '0'.repeat(clock - clockCx)
            };
            const cxSoul = climaxBonus(input.ownBattle?.cx ?? own?.cx);
            const hasWaiting = input.cards.some((a)=>a.waiting === true);
            const cardRows = input.cards.map((entry)=>find.get(versions.resolve(entry.code)));
            if (!own && cardRows.some((c)=>c && markerRules(String(c.effect)).continuous)) own = {};
            if (own) {
                const traits = new Map();
                function register(code, local) {
                    if (!code || traits.has(code)) return;
                    const card = local ?? find.get(versions.resolve(code));
                    if (card?.type === '角色卡' && card.traits != null) {
                        traits.set(code, JSON.parse(String(card.traits)));
                        return;
                    }
                    const printed = cardIds.get(code.normalize('NFKC').trim().toUpperCase());
                    if (printed?.type === '角色卡') traits.set(code, printed.traits);
                }
                for (const row of cardRows)if (row) register(String(row.code), row);
                for (const code of own.otherFront ?? [])register(code);
                for (const c of own.zones ?? [])if (c.zone === '其他舞台' || c.zone === '舞台') register(c.name);
                if ((own.zones ?? []).filter((c)=>c.zone === '其他舞台' || c.zone === '舞台').reduce((sum, c)=>sum + c.n, 0) > 2) throw Error('后列最多两张角色，请检查是否重复登记。');
                const frontCount = input.cards.filter((a)=>!a.waiting && !a.enabled?.includes(a.marker)).length + (own.otherFront ?? []).filter(Boolean).length;
                if (frontCount > 3 && (own.completeZones?.includes('舞台') || own.zones?.some((c)=>c.zone === '其他舞台'))) throw Error('前列最多三张角色，攻击方案中的角色无需重复登记。');
                own.stageTraits = traits;
            }
            let checkFront = false;
            const rides = [];
            const phaseWarnings = [];
            const positions = [];
            const departures = new Map();
            let reservedStock = 0, reservedHand = 0;
            const actors = input.cards.map((entry, i)=>{
                const card = cardRows[i];
                if (!card || !card.configured) throw new Error('所选卡牌的伤害效果待配置。');
                if (card.type !== '角色卡') throw Error('事件卡只能加入斩杀事件，不能作为攻击角色。');
                if (entry.attackMode !== undefined && ![
                    '自动',
                    '正面',
                    '侧面'
                ].includes(entry.attackMode)) throw Error('攻击方式无效。');
                if (entry.waiting && entry.markers?.length) throw Error('待机候选还未在舞台上，请先取消起始指示物。');
                if (entry.pendingEntry !== undefined && typeof entry.pendingEntry !== 'boolean') throw Error('请核对登场状态。');
                if (entry.pendingEntry && (entry.marker != null || entry.markers?.length || entry.fromWaiting)) throw Error('联动登场前不能同时登记为待机、贴付来源或持有指示物的角色。');
                const attached = resolveMarkers(String(card.name), entry.markers ?? [], String(card.code), entry.answers);
                if ((entry.waiting || entry.fromWaiting || entry.pendingEntry || entry.entrySource && entry.entrySource !== '手牌') && attached.rides.some((r)=>r.timing === '登场' && r.choice !== 'done')) throw Error('本次登场来源不符合手牌登场能力的要求。');
                const markerNames = attached.names;
                rides.push(...attached.rides);
                phaseWarnings.push(...attached.manual);
                const rideActions = rideRegions(attached.rides.filter((r)=>r.index >= 0));
                const arrivalActions = rideRegions(attached.rides.filter((r)=>r.index < 0));
                const continuous = markerRules(String(card.effect)).continuous;
                const newPower = entry.power === undefined ? card.power : entry.power;
                positions.push({
                    markerNames,
                    continuous,
                    markerBonus: attached.power,
                    code: String(card.code),
                    name: String(card.name),
                    lane: entry.lane === undefined ? undefined : integer(entry.lane, 0, 2, '前列位置'),
                    power: newPower == null ? null : integer(newPower, 0, 1000000, '己方当前战斗力'),
                    attackMode: entry.attackMode,
                    printedLevel: card.level == null ? null : Number(card.level)
                });
                let soul = integer(entry.soul, 0, 6, '攻击伤害') + cxSoul;
                const configured = cardEvents(JSON.parse(String(card.events)));
                if (!configured.some((a)=>a.actions?.some((n)=>n.op === 'countMarkers')) && recognize(String(card.effect), String(card.type))?.some((a)=>a.actions?.some((n)=>n.op === 'countMarkers'))) throw Error('此卡的旧配置没有动态指示物计数，请重新解析并确认保存。');
                checkFront ||= configured.some((a)=>a.requirements?.some((r)=>r.kind === '前列无其他角色'));
                const auto = [
                    ...entry.auto ?? []
                ], enabled = [
                    ...entry.enabled ?? []
                ];
                if (entry.pendingEntry) {
                    const candidates = configured.flatMap((a, j)=>a.entry && a.entry.from === entry.entrySource ? [
                            j
                        ] : []);
                    if (candidates.length !== 1) throw Error(card.code + ' · 请核对本次联动登场的来源和效果。');
                    const id = candidates[0], row = configured[id], cost = row.entry;
                    if (own?.level !== undefined && own.level < (cost.minLevel ?? 0)) throw Error(card.code + ' · 联动登场需要己方等级至少为 ' + cost.minLevel + '。');
                    if (auto.includes(id)) auto.splice(auto.indexOf(id), 1);
                    if (!enabled.includes(id)) enabled.push(id);
                    const key = cost.from + ':' + cardId(String(card.code), '角色卡');
                    const count = (departures.get(key) ?? 0) + 1;
                    departures.set(key, count);
                    const have = own?.zones?.filter((z)=>z.zone === cost.from && sameName(z.name, String(card.code), '角色卡')).reduce((sum, c)=>sum + c.n, 0) ?? 0;
                    if (own?.completeZones?.includes(cost.from) && have < count) throw Error(card.code + ' · ' + cost.from + '登记张数不足。');
                    reservedStock += (cost.stock ?? 0) + Number(cost.from === '库存');
                    reservedHand += (cost.hand ?? 0) + Number(cost.from === '手牌');
                    if (reservedStock > (own?.stock ?? Infinity) || reservedHand > (own?.hand ?? Infinity)) throw Error('联动登场合计需要 ' + reservedStock + ' 费、弃 ' + reservedHand + ' 张手牌，请核对高潮放置时的数量。');
                    phaseWarnings.push(card.code + ' · ' + row.condition + '。按已选择登场计算，请确认未登记的条件与费用。');
                }
                if (configured.some((a)=>a.timing === '高潮放置时') && own?.cx === undefined && (!configured.some((a)=>a.entry) || entry.pendingEntry)) phaseWarnings.push(card.code + ' · 未登记高潮，按联动满足计算，未自动增加高潮魂值。');
                if (entry.entrySource === '控室') entry.fromWaiting = true;
                const pay = entry.markerPayment ?? 'auto';
                if (![
                    'auto',
                    'off',
                    'on'
                ].includes(pay)) throw Error('请核对指示物的支付方式。');
                if (entry.waiting && entry.markers?.some((m)=>m.granted)) throw Error('待机候选尚未在舞台上，不能在高潮阶段获得贴付能力。');
                for (const peek of attached.peeks){
                    if (own?.cx !== undefined && !sameName(own.cx, peek.cx, '高潮卡')) throw Error(peek.code + ' 假摩卡需要高潮区有「' + peek.cx + '」。若已结算，请只填指示物卡号。');
                    enabled.push(configured.length);
                    configured.push(...peek.event);
                    phaseWarnings.push(peek.code + ' · 攻击阶段开始 · 已选择贴付，假摩卡看顶至多 ' + peek.event[0].x + ' 张，送控室后洗切。' + (own?.cx === undefined ? '按「' + peek.cx + '」联动满足计算。' : ''));
                }
                for (const extra of attached.events){
                    if (pay === 'auto') auto.push(configured.length);
                    if (pay === 'on') enabled.push(configured.length);
                    configured.push(extra);
                }
                const standby = configured.find(isStandbyStand);
                if (standby?.noSoulGain && (entry.waiting || entry.fromWaiting)) soul = Math.min(soul, Number(card.soul));
                staged ||= configured.some((a)=>stagedOnly(a) || a.entry || a.sources || a.timing === '高潮放置时');
                configured.forEach((a, i)=>{
                    const included = entry.enabled?.includes(i) || entry.auto?.includes(a.choice ? configured.findIndex((b)=>b.choice === a.choice) : i) || !a.condition && !a.choice && !a.optional;
                    if (included && a.gate === '公开牌顶' && entry.odds?.[i] === undefined) reveals.push(a);
                    if ((included || a.choice) && ([
                        '公开等级烧',
                        '公开潮数烧'
                    ].includes(a.kind) || a.actions && programNeeds(a.actions).self || hasWaiting && isStandbyStand(a))) reveals.push(a);
                });
                for (const [index, strategy] of Object.entries(entry.strategies ?? {})){
                    const a = configured[Number(index)];
                    if (!a || ![
                        '留潮在控室',
                        '让潮回牌库'
                    ].includes(strategy)) throw Error('请核对本次选牌策略。');
                    const rule = selectionFor(a.kind, a.x, a.selection);
                    if (!rule) throw Error('该效果不能调整选牌策略。');
                    a.selection = selectionFor(a.kind, a.x, {
                        ...rule,
                        strategy
                    });
                }
                if (entry.marker != null) {
                    const m = configured[entry.marker];
                    if (!Number.isInteger(entry.marker) || !m || m.timing !== '攻击阶段开始' || m.kind !== '假摩卡' || !String(card.effect).includes('作为指示物')) throw Error('请核对作为指示物的效果。');
                }
                const otherFront = cardRows.flatMap((r, j)=>r && j !== i && !input.cards[j].waiting && !input.cards[j].enabled?.includes(input.cards[j].marker) ? [
                        String(r.code)
                    ] : []);
                otherFront.push(...own?.otherFront ?? []);
                const uncertainMarker = input.cards.some((c)=>c.marker != null && c.auto?.includes(c.marker));
                return buildActor(String(card.name), soul, configured, {
                    ...entry,
                    printedSoul: Number(card.soul),
                    ownBattle: own,
                    arrivalActions,
                    rideActions,
                    markerNames,
                    enabled,
                    auto,
                    otherFront,
                    frontComplete: own?.frontComplete && !uncertainMarker
                });
            });
            if (own && departures.size) {
                if (own.stock !== undefined) own.stock -= reservedStock;
                if (own.hand !== undefined) own.hand -= reservedHand;
                for (const z of own.zones ?? []){
                    const key = z.zone + ':' + cardId(z.name, '角色卡'), n = Math.min(departures.get(key) ?? 0, z.n);
                    z.n -= n;
                    departures.set(key, (departures.get(key) ?? 0) - n);
                }
                own.zones = own.zones?.filter((z)=>z.n);
            }
            if (!Array.isArray(input.history)) throw Error('结算记录无效。');
            if (rides.length > 150) throw Error('主阶段动作过多，请将已执行的动作改为已结算。');
            for (const cmd of rideCommands(rides)){
                if (cmd.op !== 'recoverRole') continue;
                const picked = printedList(cmd.ride.returnCodes);
                if (picked.length > cmd.limit) throw Error(cmd.ride.name + ' 回收上限为 ' + cmd.limit + ' 张。');
                for (const id of picked){
                    const target = cardIds.get(id);
                    if (!target || target.type !== '角色卡' || cmd.trait && !target.traits.includes(cmd.trait)) throw Error('搭乘回收对象须为《' + cmd.trait + '》角色：' + id);
                    const zone = cmd.ride.returnTo === 'hand' ? '手牌' : '库存';
                    if (own) {
                        const key = cardId(id);
                        const known = own.zones?.find((z)=>z.zone === '控室' && z.name === key && z.n > 0);
                        if (known) known.n--;
                        else if (own.completeZones?.includes('控室')) throw Error('已登记控室中缺少 ' + id);
                        own.zones = [
                            ...(own.zones ?? []).filter((z)=>z.n),
                            {
                                zone,
                                name: key,
                                n: 1
                            }
                        ];
                        if (zone === '手牌' && own.hand !== undefined) {
                            if (own.hand >= 50) throw Error('搭乘回收后手牌超过 50 张。');
                            own.hand++;
                        }
                        if (zone === '库存' && own.stock !== undefined) {
                            if (own.stock >= 50) throw Error('搭乘回收后库存超过 50 张。');
                            own.stock++;
                        }
                    }
                    if (zone === '手牌' && hands.self) {
                        const card = await cachedHandCard(id);
                        if (!card) throw Error('缺少回收卡的手牌资料：' + id);
                        hands.self.cards.push(card);
                    }
                }
            }
            if (pool) solve(initial, [], [], pool);
            if (reveals.some((a)=>[
                    '公开等级烧',
                    '公开潮数烧',
                    '动作组合'
                ].includes(a.kind) || isStandbyStand(a)) && (!pool || t.deckId === undefined)) throw Error('公开等级烧、公开潮数烧或待机候选需要导入我方卡组，并启用随机触发或已知牌顶模式。');
            const initialCodes = t?.knownCodes ?? [];
            if (!Array.isArray(initialCodes) || initialCodes.length > 50 || initialCodes.some((c)=>typeof c !== 'string' || c.length > 60)) throw Error('已知牌顶卡号无效。');
            rides.sort((a, b)=>Number(b.timing === '登场') - Number(a.timing === '登场'));
            const plan = rideDeck(rides, pool?.known ?? [], initialCodes, !!pool);
            const knownCodes = plan.codes;
            if (pool) {
                pool = {
                    ...pool,
                    known: plan.known
                };
                solve(initial, [], [], pool);
            }
            if (knownCodes.length && (!pool || t.deckId === undefined)) throw Error('按卡号指定牌顶需要先导入我方卡组。');
            if ((reveals.length || knownCodes.length) && pool && t.remaining !== undefined) {
                const deck = await decks.current();
                if (!deck || t.deckId !== undefined && t.deckId !== deck.deckId) throw Error('请重新加载我方卡组或切换到手动估计。');
                pool = withFaces(pool, reveals, deck, t.remaining, knownCodes);
            }
            if (pool) {
                if (knownCodes.length && !pool.knownFaces) throw Error('请先加载我方卡组明细，或改填触发魂值。');
                pool = resolveRideDeck(pool, plan);
            }
            const rideLog = rides.map((r)=>{
                const notes = [];
                if (r.choice === 'done') notes.push('已结算');
                else for (const a of r.options[r.choice]){
                    if (a.op === 'power') notes.push('战斗力 +' + a.amount);
                    if (a.op === 'damage') notes.push('烧 ' + a.points + ' × ' + (a.times ?? 1));
                    if (a.op === 'washStock') notes.push('洗费一次');
                    if (a.op === 'lookOwnTop') notes.push((r.top || '沿用已知牌顶') + ' · ' + ({
                        top: '留顶',
                        bottom: '置底',
                        room: '送控室'
                    })[r.destination]);
                    if (a.op === 'recoverRole') notes.push('回收 ' + printedList(r.returnCodes).length + ' 张' + (r.returnTo === 'hand' ? '回手' : '进库存'));
                }
                return r.timing + (r.listener ? '（' + r.listener + '）' : '') + ' · ' + r.name + ' · ' + notes.join(' → ');
            });
            if (input.history.every((s)=>typeof s?.kind === 'string')) {
                const steps = input.history.map((s)=>({
                        index: integer(s.index, 0, actors.length - 1, '卡牌序号'),
                        kind: field(s.kind, 12, true),
                        value: field(s.value ?? '', 300)
                    }));
                return send({
                    rideLog: [
                        ...rideLog,
                        ...phaseWarnings
                    ],
                    ...await backgroundSolve(res, input.preview === true, initial, actors, actions, steps, pool, input.levels, input.setupId, opponents || own || checkFront || positions.some((p)=>p.markerNames?.length) ? {
                        opponents,
                        own,
                        actors: positions
                    } : undefined)
                });
            }
            if (staged || opponents || own) throw Error('带执行条件或双方战局的效果需要分阶段记录。');
            if (input.history.length > actors.length || input.history.some((s)=>s?.kind != null)) throw Error('结算记录无效。');
            const history = input.history.map((entry)=>({
                    index: integer(entry.index, 0, actors.length - 1, '卡牌序号'),
                    variant: entry.variant == null ? undefined : integer(entry.variant, 0, 63, '选项序号'),
                    observation: field(entry.observation, 2000),
                    bonus: entry.bonus == null ? null : integer(entry.bonus, 0, 2, '触发魂'),
                    counts: entry.counts === undefined ? [] : Array.isArray(entry.counts) ? entry.counts.map((n)=>n === null ? null : integer(n, 1, 12, '取消翻牌数')) : (()=>{
                        throw Error('翻牌记录无效。');
                    })()
                }));
            return send({
                rideLog,
                ...await backgroundSolve(res, false, initial, actors, actions, history, pool, input.levels, input.setupId)
            });
        }
        return send({
            error: '页面不存在。'
        }, 404);
    } catch (error) {
        return send({
            error: error instanceof Error ? error.message : '操作失败。'
        }, 400);
    }
}
start(route);
