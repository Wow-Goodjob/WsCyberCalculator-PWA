import { revealKey, isStandbyStand } from './events.js';
import { triggerFaceKey, drawTriggers } from './engine.js';
import { describesCard, cardId } from './identity.js';
import { programNeeds, matchesFilter } from './actions.js';
function bottomDraw(pool) {
    const faces = pool.faces, keys = faces.map(triggerFaceKey), n = pool.counts.reduce((a, b)=>a + b, 0);
    const fixed = pool.knownFaces ?? [], bottom = pool.bottomFaces ?? [];
    const reserved = Math.max(pool.known.length, fixed.length, pool.topFace ? 1 : 0);
    const forced = bottom.at(-1) ?? fixed[n - 1] ?? (n === 1 ? pool.topFace : undefined);
    const available = faces.map((f, i)=>{
        if (forced) return Number(keys[i] === forced);
        const known = fixed.length ? fixed : pool.topFace ? [
            pool.topFace
        ] : [];
        const rest = f.n - known.filter((k)=>k === keys[i]).length;
        const same = pool.counts[f.bonus] - known.filter((k)=>faces[keys.indexOf(k)].bonus === f.bonus).length;
        if (n === reserved) return pool.known[n - 1] === f.bonus ? rest : 0;
        const slots = pool.known.slice(known.length).filter((x)=>x === f.bonus).length;
        return same ? rest * Math.max(0, same - slots) / same : 0;
    });
    const sum = available.reduce((x, y)=>x + y, 0);
    return faces.flatMap((f, i)=>{
        if (!f.n || !available[i]) return [];
        const counts = pool.counts.slice();
        counts[f.bonus]--;
        return [
            {
                ...f,
                weight: available[i] / sum,
                pool: {
                    ...pool,
                    counts,
                    known: pool.known.slice(0, n - 1),
                    knownFaces: fixed.slice(0, n - 1),
                    bottomFaces: bottom.slice(0, -1),
                    faces: faces.map((v, j)=>i === j ? {
                            ...v,
                            n: v.n - 1
                        } : v)
                }
            }
        ];
    });
}
export function observeOwn(pool, count, shuffle, bottom = false) {
    if (!pool.faces?.length) throw Error('公开己方牌顶需要卡组明细。');
    const n = Math.min(count, pool.counts.reduce((a, b)=>a + b, 0));
    if (!n) throw Error('己方牌库已空，暂不模拟己方刷新。');
    const keys = pool.faces.map(triggerFaceKey);
    let states = [
        {
            order: [],
            pool,
            weight: 1
        }
    ];
    for(let i = 0; i < n; i++){
        const next = new Map();
        for (const b of states)for (const d of bottom ? bottomDraw(b.pool) : drawTriggers(b.pool)){
            const order = [
                ...b.order,
                keys.indexOf(triggerFaceKey(d))
            ];
            if (shuffle) order.sort((a, b)=>a - b);
            const key = order.join('.'), old = next.get(key), weight = b.weight * d.weight;
            if (old) old.weight += weight;
            else next.set(key, {
                order,
                pool: d.pool,
                weight
            });
            if (next.size > 15000) throw Error('公开结果种类过多，请减少公开张数或提供已知牌顶。');
        }
        states = [
            ...next.values()
        ];
    }
    if (!states.length) throw Error('公开结果与已知牌顶不一致。');
    return states.map((b)=>{
        const faces = b.order.map((i)=>pool.faces[i]);
        const cards = faces.map((f)=>({
                cx: !!f.cx,
                level: f.level,
                hits: pool.filters?.filter((_, i)=>f.mask[i] === '1') ?? []
            }));
        const known = [
            ...faces.map((f)=>f.bonus),
            ...b.pool.known
        ];
        const knownFaces = [
            ...b.order.map((i)=>keys[i]),
            ...b.pool.knownFaces ?? []
        ];
        const bottomFaces = b.pool.bottomFaces;
        const label = faces.map((f)=>(f.cx ? 'CX' : '非潮') + (f.level === undefined ? '' : ' L' + f.level) + ' +' + f.bonus + '魂' + (f.mask ? ' · 条件' + f.mask : '') + (f.standby ? ' · ' + f.standby : '')).join(shuffle ? '、' : ' → ');
        if (bottom) {
            const bottomFaces = [
                ...b.pool.bottomFaces ?? [],
                ...b.order.map((i)=>keys[i]).reverse()
            ];
            return {
                value: b.order.join('.'),
                weight: b.weight,
                cards,
                label,
                pool: shuffle ? pool : {
                    ...pool,
                    bottomFaces
                }
            };
        }
        return {
            value: b.order.join('.'),
            weight: b.weight,
            cards,
            label,
            pool: shuffle ? pool : {
                ...pool,
                known,
                knownFaces,
                bottomFaces,
                topFace: undefined
            }
        };
    });
}
export function withFaces(pool, rows, deck, remaining, knownCodes = []) {
    const checks = new Map(rows.filter((a)=>a.gate === '公开牌顶').map((a)=>[
            revealKey(a),
            a
        ]));
    const programs = rows.filter((a)=>a.actions).map((a)=>programNeeds(a.actions)).filter((n)=>n.self);
    const filters = new Map(programs.flatMap((n)=>[
            ...n.filters
        ]));
    const needsLevel = rows.some((a)=>a.kind === '公开等级烧') || programs.some((n)=>n.levels);
    const needsCx = rows.some((a)=>a.kind === '公开潮数烧') || !!programs.length;
    const nameKey = (s)=>cardId(s, '高潮卡').normalize('NFKC').replace(/\s/g, '');
    const standbyNames = new Map(rows.filter((a)=>isStandbyStand(a) && a.standbyName).map((a)=>[
            nameKey(a.standbyName),
            a.standbyName
        ]));
    if (!checks.size && !needsLevel && !needsCx && !standbyNames.size && !knownCodes.length) return pool;
    if (checks.size + filters.size > 12) throw Error('一个方案最多使用 12 种公开牌顶条件。');
    if (!Array.isArray(remaining) || remaining.length !== deck.items.length) throw Error('请重新加载我方卡组。');
    const faces = [];
    const cardFaces = [];
    const counts = [
        0,
        0,
        0
    ];
    for (const [i, c] of deck.items.entries()){
        const n = remaining[i];
        if (!Number.isInteger(n) || n < 0 || n > c.n) throw Error('请核对每种卡的剩余张数。');
        if (!n) continue;
        const bonus = c.triggers;
        counts[bonus] += n;
        const mask = [
            ...checks.values()
        ].map((a)=>a.names?.some((n)=>describesCard(n, c)) || c.type === '角色卡' && a.traits?.some((t)=>c.traits.includes(t)) ? '1' : '0').join('') + [
            ...filters.values()
        ].map((f)=>matchesFilter(f, c) ? '1' : '0').join('');
        const level = needsLevel ? c.type === '高潮卡' ? 0 : c.level : undefined;
        if (needsLevel && (!Number.isInteger(level) || level < 0)) throw Error('缺少己方卡片的等级资料。');
        const standby = c.type === '高潮卡' && c.effect.includes('【待机】') ? standbyNames.get(nameKey(c.code || c.name)) ?? standbyNames.get(nameKey(c.name)) : undefined;
        const face = {
            bonus,
            mask,
            n,
            level,
            standby,
            cx: needsCx ? c.type === '高潮卡' : undefined
        };
        cardFaces[i] = triggerFaceKey(face);
        const old = faces.find((f)=>triggerFaceKey(f) === triggerFaceKey(face));
        if (old) old.n += n;
        else faces.push(face);
    }
    if (counts.some((n, i)=>n !== pool.counts[i])) throw Error('触发张数与卡组明细不符。请在「我方卡组」调整各卡剩余张数，或将公开牌顶切换为手动估计。');
    const keys = [
        ...checks.keys(),
        ...filters.keys()
    ];
    if (!knownCodes.length) return {
        ...pool,
        faces,
        filters: keys
    };
    const available = remaining.slice();
    const known = [], knownFaces = [];
    for (const code of knownCodes){
        const key = code.trim().toUpperCase();
        let index = deck.items.findIndex((c, i)=>available[i] > 0 && c.id.toUpperCase() === key);
        if (index < 0) index = deck.items.findIndex((c, i)=>available[i] > 0 && (c.code.toUpperCase() === key || c.baseCode.toUpperCase() === key));
        if (index < 0) throw Error('已知牌顶卡号不在剩余牌库中：' + code);
        available[index]--;
        known.push(deck.items[index].triggers);
        knownFaces.push(cardFaces[index]);
    }
    return {
        ...pool,
        known,
        knownFaces,
        faces,
        filters: keys
    };
}
