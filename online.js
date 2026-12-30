import { searchKeys, rankCards, normalize } from './search.js';
const base = "https://www.uclimax.top/";
const iconNames = {
    standby: '待机',
    choice: '选择',
    bounce: '风',
    treasure: '宝',
    stock: '袋',
    salvage: '扉',
    gate: '门',
    draw: '书',
    shot: '炎',
    soul: '魂'
};
function decode(bytes) {
    const { cols: c, valueMaps: m, filterOptions: f } = bytes;
    const rows = [];
    for(let i = 0; i < c.id.length; i++){
        const type = m.typeMap[c.type[i]];
        const code = c.id[i], name = c.name[i], soul = type === '角色卡' ? f.souls[c.soul[i]] : 0;
        const effect = (m.effects[c.effect[i]] ?? '').replace(/<img[^>]*effect-icons\/([\w-]+)\.webp[^>]*>/gi, (_, id)=>'【' + (iconNames[id] || id) + '】').replace(/<br\s*\/?>/gi, '\n');
        if (!code || !name || typeof effect !== 'string' || !Number.isInteger(soul)) continue;
        const traits = (c.trait[i] ?? []).map((j)=>f.traits[j]).filter(Boolean);
        const level = type === '高潮卡' ? 0 : c.level[i];
        const power = type === '角色卡' && Number.isFinite(c.power[i]) ? Math.round(c.power[i] * 500) : null;
        rows.push({
            code,
            name,
            soul,
            type,
            effect,
            traits,
            level,
            power,
            baseCode: c.baseId[i] || code,
            triggers: c.tsc[i]
        });
    }
    if (!rows.length) throw Error('UClimax 数据格式已变化');
    const byCode = new Map(rows.map((r)=>[
            r.code.toUpperCase(),
            r
        ]));
    const bySearchCode = new Map();
    for (const row of rows){
        const key = normalize(row.code);
        if (!bySearchCode.has(key)) bySearchCode.set(key, row);
        else bySearchCode.set(key, undefined);
    }
    const cxGroups = new Map();
    const families = new Map();
    for (const row of rows){
        const original = byCode.get(row.baseCode.toUpperCase());
        const ordinary = original && /\d$/.test(original.code) && row.code.startsWith(original.code) && /^[A-Za-z]+$/.test(row.code.slice(original.code.length));
        const same = ordinary && row.name === original.name && row.type === original.type && row.soul === original.soul && row.effect === original.effect && row.triggers === original.triggers && row.level === original.level && row.power === original.power && JSON.stringify(row.traits) === JSON.stringify(original.traits);
        row.baseCode = same ? original.code : row.code;
    }
    for (const row of rows){
        if (row.type === '高潮卡' && row.effect.trim() && Number.isInteger(row.triggers)) {
            const key = JSON.stringify([
                row.name,
                row.effect,
                row.triggers
            ]);
            const representative = cxGroups.get(key) ?? row.baseCode;
            cxGroups.set(key, representative);
            row.baseCode = representative;
        }
        const versions = families.get(row.baseCode) ?? [];
        versions.push(row.code);
        families.set(row.baseCode, versions);
    }
    const searchable = rows.filter((r)=>r.code === r.baseCode).map((r)=>{
        const keys = searchKeys(r.code, r.name, r.type === '高潮卡' ? 'CX,潮卡,高潮卡' : r.type);
        keys.literal.push(...(families.get(r.code) ?? []).filter((code)=>code !== r.code).map(normalize));
        return {
            ...r,
            keys
        };
    });
    return {
        byCode,
        bySearchCode,
        families,
        searchable
    };
}
const data = decode(await new Response((await fetch("./cards.gz")).body.pipeThrough(new DecompressionStream("gzip"))).json());
const cachedCatalog = async ()=>data, catalog = cachedCatalog;
export async function cachedFamily(code) {
    try {
        const catalog = await cachedCatalog();
        const row = catalog.byCode.get(code.normalize('NFKC').trim().toUpperCase()) ?? catalog.bySearchCode.get(normalize(code));
        if (!row) return;
        return {
            code: row.baseCode,
            versions: catalog.families.get(row.baseCode) ?? [
                row.code
            ]
        };
    } catch  {
        return undefined;
    }
}
export async function cachedHandCard(code) {
    try {
        const data = await cachedCatalog();
        const c = data.byCode.get(code.normalize('NFKC').trim().toUpperCase()) ?? data.bySearchCode.get(normalize(code));
        if (c) return {
            name: c.name,
            type: c.type,
            code: c.code,
            level: c.level,
            soul: c.soul,
            traits: c.traits
        };
    } catch  {
        return undefined;
    }
}
export async function printedCards() {
    try {
        return (await cachedCatalog()).byCode;
    } catch  {
        return new Map();
    }
}
export async function cachedStats(code) {
    try {
        const data = await cachedCatalog();
        const row = data.byCode.get(code.normalize('NFKC').trim().toUpperCase()) ?? data.bySearchCode.get(normalize(code));
        if (row) return {
            level: row.level,
            power: row.power,
            traits: row.traits
        };
    } catch  {}
    return {};
}
export async function searchOnline(query) {
    const q = query.normalize('NFKC').toLowerCase().replace(/\s/g, '');
    if (!q) return [];
    const data = await catalog();
    const exact = data.byCode.get(q.toUpperCase()) ?? data.bySearchCode.get(normalize(q));
    const original = exact ? data.byCode.get(exact.baseCode.toUpperCase()) : undefined;
    const matches = original ? [
        {
            ...original,
            phonetic: false,
            approximate: false,
            exactCode: true
        }
    ] : rankCards(data.searchable, q, 40);
    return matches.map((r)=>({
            phonetic: r.phonetic,
            approximate: r.approximate,
            exactCode: r.exactCode,
            type: r.type,
            code: r.code,
            name: r.name,
            soul: r.soul,
            level: r.level,
            power: r.power,
            traits: r.traits,
            icons: r.type === '高潮卡' ? climaxIcons(r.effect, r.triggers) : r.triggers ? '魂 × ' + r.triggers : '无触发魂',
            versions: data.families.get(r.code) ?? [
                r.code
            ],
            source: base + 'search/ws',
            effect: r.effect.replace(/<br\s*\/?>/gi, '\n'),
            aliases: '',
            events: '[]',
            configured: 0,
            remote: true
        }));
}
export function printedLinks(card) {
    if (card.type !== '角色卡') return [];
    return Array.from(card.effect.matchAll(/^(?:【永】\s*)?【LINK】([^\r\n]+)/gm), (m)=>m[1].trim());
}
export function climaxIcons(effect, soul) {
    const icons = [
        ...effect.matchAll(/【([^】]+)】\s*[:：]/g)
    ].map((m)=>m[1]);
    if (soul) icons.push('魂 × ' + soul);
    return icons.join(' · ') || '无触发魂';
}
export async function importDeck(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((s)=>s.trim()).filter(Boolean);
    if (!lines.length || lines.length > 50) throw Error('请导入 1 至 50 张卡片，每行一个卡号。');
    const copies = new Map();
    for (const line of lines){
        const match = line.normalize('NFKC').match(/^([^\s×*]+?)(?:\s*[x×*]\s*(\d+)|\s+(\d+))?$/i);
        if (!match) throw Error('无法识别该行：' + line);
        const id = match[1].toUpperCase(), n = Number(match[2] || match[3] || 1);
        if (n < 1 || n > 50) throw Error('数量无效：' + line);
        copies.set(id, (copies.get(id) || 0) + n);
    }
    const total = [
        ...copies.values()
    ].reduce((a, b)=>a + b, 0);
    if (total > 50) throw Error('卡组不能超过 50 张。');
    const byId = (await catalog()).byCode;
    const counts = [
        0,
        0,
        0
    ], items = [], unknown = [];
    let cx = 0, characters = 0, events = 0;
    for (const [id, n] of copies){
        const r = byId.get(id) ?? byId.get(id.replace(/(\d)[PA]$/, '$1'));
        if (!r || ![
            0,
            1,
            2
        ].includes(r.triggers)) {
            unknown.push(id);
            continue;
        }
        counts[r.triggers] += n;
        if (r.type === '高潮卡') cx += n;
        else if (r.type === '角色卡') characters += n;
        else events += n;
        items.push({
            id,
            n,
            code: r.code,
            name: r.name,
            type: r.type,
            traits: r.traits,
            level: r.level,
            triggers: r.triggers,
            effect: r.effect,
            baseCode: r.baseCode
        });
    }
    if (unknown.length) throw Error('未识别，原设置未变。请核对卡号：' + unknown.join('、'));
    return {
        total,
        counts,
        items,
        cx,
        characters,
        events
    };
}
