import { mapReferences } from './identity.js';
import { addClock, draw, drawTriggers, segment } from './engine.js';
import { executeRegion, operations, template } from './zones.js';
import { isPeek, selectionFor } from './selection.js';
import { extractRequirements, validatedRequirements } from './battle.js';
import { compileAbility, validateProgram, programNeeds } from './actions.js';
import { runSetupProgram } from './stages.js';
export const kinds = [
    '洗费',
    '摇匀',
    '排潮反洗',
    '反洗',
    '摩卡',
    '假摩卡',
    '做顶',
    '扒底烧',
    '高级扒底烧',
    '毛球',
    '思出扒底烧',
    '射血',
    '射血烧',
    '伤害（判定）',
    '伤害（不判定）'
];
export function checkActions(events) {
    if (!Array.isArray(events) || events.length > 40) throw Error('最多输入 40 行事件。');
    for (const a of events)if (![
        ...kinds,
        '动作组合'
    ].includes(a.kind) || ![
        '始终',
        '命中',
        '取消'
    ].includes(a.when) || ![
        a.x,
        a.repeat
    ].every((v)=>Number.isInteger(v) && v >= 0 && v <= 10)) throw Error('请核对事件、条件及数值（0–10）。');
    for (const a of events){
        if (a.kind !== '动作组合' && a.actions !== undefined) throw Error('仅动作组合可以携带动作数组。');
        if (a.kind === '动作组合') {
            if (a.repeat !== 1 || a.x !== 1) throw Error('组合动作的次数请写入动作内部。');
            const list = validateProgram(a.actions);
            if (list.some((op)=>[
                    'stand',
                    'standby'
                ].includes(op.op))) throw Error('竖置只适用于角色攻击。');
        }
        selectionFor(a.kind, a.x, a.selection);
    }
}
function merge(list) {
    const map = new Map();
    for (const b of list){
        const key = JSON.stringify([
            b.s,
            b.n
        ]);
        const prev = map.get(key);
        if (prev) prev.p += b.p;
        else map.set(key, {
            ...b
        });
        if (map.size > 12000) throw Error('精确分支过多，请缩短事件序列。');
    }
    return [
        ...map.values()
    ];
}
function refresh(b) {
    const { s, p, n } = b;
    if (s.deck || s.clock >= 28) return [
        b
    ];
    if (!s.room) return [
        {
            ...b,
            s: {
                ...s,
                clock: 28
            }
        }
    ];
    const shuffled = {
        ...s,
        deck: s.room,
        cx: s.roomCx,
        room: 0,
        roomCx: 0,
        top: 0,
        bottom: 0,
        knownTop: undefined,
        knownBottom: undefined
    };
    return draw(shuffled).flatMap((d)=>refresh({
            s: addClock(d.state, String(d.cx)),
            p: p * d.probability,
            n
        }));
}
function burn(b, x) {
    if (!x || b.s.clock >= 28) return [
        b
    ];
    const s = b.s;
    const required = s.filter?.[s.trace?.length ?? 0];
    return segment(s, x).filter((d)=>required == null || required === d.revealed).map((d)=>{
        const next = {
            ...d.state,
            last: d.observation
        };
        if (s.trace) {
            next.trace = [
                ...s.trace,
                d.observation + '（' + x + '点）'
            ];
            next.damage = [
                ...s.damage,
                x
            ];
        }
        return {
            s: next,
            p: b.p * d.probability,
            n: 0
        };
    });
}
function move(b, a, deferDamage = false) {
    const { kind, x } = a;
    const { s, p } = b;
    const one = (s)=>[
            {
                s,
                p,
                n: 0
            }
        ];
    if (kind === '伤害（不判定）') return burn(b, x);
    if (kind === '伤害（判定）') {
        if (s.trace) s.last = undefined;
        if (!s.own) return burn(b, x);
        const choices = drawTriggers(s.own);
        if (!choices.length) throw Error('我方牌库不足以完成触发。');
        return choices.flatMap((t)=>burn({
                s: {
                    ...s,
                    own: t.pool,
                    bonus: s.trace ? t.bonus : undefined
                },
                p: p * t.weight,
                n: 0
            }, x + t.bonus));
    }
    if (operations.includes(kind)) {
        return executeRegion(s, template(kind, x, a.selection)).map((r)=>({
                s: r.state,
                p: p * r.weight,
                n: deferDamage && isPeek(kind) ? (r.vars.seen ?? []).filter((c)=>c.cx).length : 0
            }));
    }
    if (kind === '射血' || kind === '射血烧') {
        return draw(s).flatMap((d)=>{
            const levels = s.levels;
            const choices = levels && !d.cx ? levels.map((v, i)=>({
                    level: i,
                    weight: v / levels.reduce((a, b)=>a + b, 0)
                })) : [
                {
                    level: 0,
                    weight: 1
                }
            ];
            return choices.filter((c)=>c.weight > 0).flatMap((c)=>{
                const next = addClock(d.state, String(d.cx));
                if (levels && !d.cx) next.levels = levels.map((v, i)=>v - Number(i === c.level));
                return refresh({
                    s: next,
                    p: p * d.probability * c.weight,
                    n: 0
                }).flatMap((r)=>deferDamage ? [
                        {
                            ...r,
                            n: d.cx ? -1 : c.level + 1
                        }
                    ] : kind === '射血' ? [
                        r
                    ] : burn(r, c.level + 1));
            });
        });
    }
    const memoryBurn = kind === '思出扒底烧';
    const count = kind === '毛球' ? 5 : memoryBurn ? (s.memory ?? 0) + 1 : x;
    let list = one(memoryBurn ? {
        ...s,
        memory: count
    } : s);
    for(let i = 0; i < count; i++){
        list = merge(list.flatMap((r)=>r.s.clock >= 28 ? [
                r
            ] : draw(r.s, true).flatMap((d)=>refresh({
                    s: {
                        ...d.state,
                        room: d.state.room + 1,
                        roomCx: d.state.roomCx + d.cx
                    },
                    p: r.p * d.probability,
                    n: r.n + d.cx
                }))));
    }
    if (deferDamage) return list;
    return list.flatMap((r)=>{
        const hits = r.n;
        r.n = 0;
        if (memoryBurn) return burn(r, hits > 0 ? x : 0);
        if (kind !== '高级扒底烧') return burn(r, kind === '毛球' ? Number(hits > 0) : hits);
        let batch = [
            r
        ];
        for(let j = 0; j < hits; j++)batch = merge(batch.flatMap((a)=>burn(a, 1)));
        return batch;
    });
}
export function stageEvent(state, a) {
    const s = {
        stock: 0,
        stockCx: 0,
        ...state
    };
    return move({
        s,
        p: 1,
        n: 0
    }, a, true).map(({ s: next, p, n })=>{
        const packets = a.kind === '高级扒底烧' ? Array(n).fill(1) : a.kind === '思出扒底烧' ? n ? [
            a.x
        ] : [] : a.kind === '毛球' ? n ? [
            1
        ] : [] : a.kind === '射血烧' ? [
            Math.abs(n)
        ] : a.kind === '扒底烧' && n ? [
            n
        ] : [];
        const visible = isPeek(a.kind) && a.selection?.chooser === '对手' ? '对手查看并结算' : isPeek(a.kind) || [
            '扒底烧',
            '高级扒底烧',
            '毛球',
            '思出扒底烧'
        ].includes(a.kind) ? '看到 ' + n + ' 张潮' : n === -1 ? '时计增加 1 张潮' : a.kind === '射血烧' || a.kind === '射血' && s.levels ? '等级 ' + (n - 1) : a.kind === '射血' ? '时计增加 1 张非潮' : '已结算';
        return {
            state: next,
            probability: p,
            packets,
            visible
        };
    });
}
export function moveObserved(state, from, to, count, needLevels) {
    if (to === '时计' && !needLevels) {
        let branches = [
            {
                s: {
                    stock: 0,
                    stockCx: 0,
                    ...state
                },
                p: 1,
                n: 0
            }
        ];
        for(let i = 0; i < count; i++){
            branches = merge(branches.flatMap((b)=>b.s.clock >= 28 ? [
                    b
                ] : draw(b.s).flatMap((d)=>refresh({
                        s: addClock(d.state, String(d.cx)),
                        p: b.p * d.probability,
                        n: b.n + d.cx
                    }))));
        }
        return branches.map((b)=>({
                state: b.s,
                weight: b.p,
                cards: Array.from({
                    length: count
                }, (_, i)=>({
                        cx: i < b.n
                    }))
            }));
    }
    if (to === '时计') {
        if (needLevels && !state.levels) throw Error('引用对手等级须填写对手等级分布。');
        return move({
            s: {
                stock: 0,
                stockCx: 0,
                ...state
            },
            p: 1,
            n: 0
        }, {
            kind: '射血',
            x: 1,
            repeat: 1,
            when: '始终'
        }, true).map(({ s, p, n })=>({
                state: s,
                weight: p,
                cards: [
                    {
                        cx: n === -1,
                        level: n === -1 ? 0 : n - 1
                    }
                ]
            }));
    }
    let list = [
        {
            s: {
                stock: 0,
                stockCx: 0,
                ...state
            },
            p: 1,
            n: 0
        }
    ];
    for(let i = 0; i < count; i++){
        list = merge(list.flatMap((b)=>b.s.clock >= 28 ? [
                b
            ] : draw(b.s, from === '对手牌底').flatMap((d)=>refresh({
                    s: {
                        ...d.state,
                        room: d.state.room + 1,
                        roomCx: d.state.roomCx + d.cx
                    },
                    p: b.p * d.probability,
                    n: b.n + d.cx
                }))));
    }
    return list.map((b)=>({
            state: b.s,
            weight: b.p,
            cards: Array.from({
                length: count
            }, (_, i)=>({
                    cx: i < b.n
                }))
        }));
}
export function runEvents(initial, events, stock = 0, stockCx = 0, levels, own, keepLevels = false, picks, ownBattle) {
    checkActions(events);
    const needsLevels = keepLevels || events.some((a)=>a.kind === '射血烧' && a.repeat || a.actions && programNeeds(a.actions).opponentLevels);
    if (needsLevels && (!Array.isArray(levels) || levels.length !== 4 || levels.some((v)=>!Number.isInteger(v) || v < 0) || levels.reduce((a, b)=>a + b, 0) !== 42)) throw Error('射血烧需填写对手整副卡组的 0–3 级张数，按 8 张 CX 计算，非潮合计 42 张。');
    let list = [
        {
            s: {
                top: 0,
                bottom: 0,
                ...initial,
                stock,
                stockCx,
                levels: needsLevels ? levels : undefined,
                own
            },
            p: 1,
            n: 0
        }
    ];
    const steps = [];
    let work = 0;
    for (const a of events){
        const gated = a.grouped === true && a.when !== '始终';
        const skipped = gated ? list.filter((b)=>b.s.last !== a.when) : [];
        if (gated) list = list.filter((b)=>b.s.last === a.when);
        for(let i = 0; i < a.repeat; i++){
            if (!a.x && [
                '做顶',
                '摩卡',
                '假摩卡',
                '反洗',
                '扒底烧',
                '高级扒底烧',
                '思出扒底烧',
                '伤害（判定）',
                '伤害（不判定）'
            ].includes(a.kind)) continue;
            const next = [];
            for (const b of list){
                if (++work > 160000) throw Error('精确分支过多，请缩短事件序列。');
                if (b.s.clock >= 28 || !gated && a.when !== '始终' && a.when !== b.s.last) next.push(b);
                else if (a.kind === '动作组合') {
                    for (const r of runSetupProgram(b.s, a.actions, b.s.own, picks, ownBattle, a.markerNames))next.push({
                        s: {
                            ...r.state,
                            own: r.pool,
                            last: r.last
                        },
                        p: b.p * r.probability,
                        n: 0
                    });
                } else next.push(...move(b, a));
                if (next.length > 100000) throw Error('精确分支过多，请缩短事件序列。');
            }
            list = merge(next);
        }
        if (gated) list = merge([
            ...list,
            ...skipped
        ]);
        const avg = (fn)=>list.reduce((v, b)=>v + b.p * fn(b.s), 0);
        steps.push({
            kind: a.kind,
            lethal: avg((s)=>Number(s.clock >= 28)),
            deck: avg((s)=>s.deck),
            cx: avg((s)=>s.cx),
            stockCx: avg((s)=>s.stockCx),
            top: avg((s)=>s.top ?? 0)
        });
    }
    return {
        steps,
        belief: list.map((b)=>({
                state: b.s,
                probability: b.p
            }))
    };
}
export const entryZones = [
    '手牌',
    '思出区',
    '控室',
    '卡组',
    '时计',
    '库存',
    '等级区',
    '指示物区'
];
function checkEntry(row) {
    const { sources, entry } = row;
    if (sources !== undefined && (!Array.isArray(sources) || !sources.length || new Set(sources).size !== sources.length || sources.some((z)=>!entryZones.includes(z)) || ![
        '登场',
        '高潮放置时',
        '攻击阶段开始',
        '攻击时',
        '攻击后'
    ].includes(row.timing))) throw Error('请核对本回合的登场来源。');
    if (entry !== undefined) {
        if (row.timing !== '高潮放置时' || !entry || !entryZones.includes(entry.from) || sources || row.choice || row.payment || Object.keys(entry).some((k)=>![
                'from',
                'minLevel',
                'stock',
                'hand'
            ].includes(k))) throw Error('联动登场须在高潮放置时登记独立的登场来源。');
        for (const k of [
            'minLevel',
            'stock',
            'hand'
        ]){
            const n = entry[k];
            if (n !== undefined && (!Number.isSafeInteger(n) || n < 0 || n > (k === 'minLevel' ? 3 : 50))) throw Error('请核对登场等级和费用。');
        }
    }
}
export const isStandbyStand = (row)=>row.kind === '竖置' && row.timing === '待机登场';
export const isAttackStand = (row)=>row.kind === '竖置' && row.timing === '攻击后';
export function normalizeStand(row) {
    if (row.kind === '再立') return {
        ...row,
        kind: '竖置',
        timing: '攻击后',
        limitPerTurn: 1
    };
    if (row.kind === '待机竖置') return {
        ...row,
        kind: '竖置',
        timing: '待机登场'
    };
    return row;
}
export function activationIndices(rows, i) {
    const id = rows[i].activation;
    return id ? rows.flatMap((r, j)=>r.activation === id ? [
            j
        ] : []) : [
        i
    ];
}
export const stagedOnly = (a)=>!!(a.executeAt || a.gate || a.payment || [
        '竖置',
        '再立',
        '待机竖置',
        '公开等级烧',
        '公开潮数烧',
        '动作组合'
    ].includes(a.kind ?? ''));
export const revealKey = (a)=>JSON.stringify([
        a.traits ?? [],
        a.names ?? []
    ]);
function execution(row) {
    const { timing, executeAt, gate, traits, names, checkText, payment } = row;
    const out = {};
    if (executeAt !== undefined && executeAt !== timing) {
        if (timing !== '攻击时' || executeAt !== '攻击后') throw Error('只能在攻击时登记本次攻击结束后执行的效果。');
        out.executeAt = executeAt;
    }
    const at = executeAt ?? timing;
    if (![
        '攻击时',
        '攻击后'
    ].includes(at) && (gate !== undefined || payment !== undefined)) throw Error('执行条件和可选支付仅支持攻击阶段。');
    if (gate !== undefined) {
        if (![
            '正面倒置',
            '公开牌顶',
            '攻击命中',
            '攻击取消',
            '此卡伤害取消',
            '条件确认'
        ].includes(gate)) throw Error('未知的执行条件。');
        if (gate === '此卡伤害取消' && (![
            '公开潮数烧',
            '动作组合'
        ].includes(row.kind) || timing !== '攻击后' || row.executeAt !== undefined || row.when !== '始终' || row.choice || row.activation || !row.limitPerTurn)) throw Error('此卡伤害取消需使用独立的攻击后效果、始终及每回合发动上限。');
        if ([
            '正面倒置',
            '攻击命中',
            '攻击取消'
        ].includes(gate) && at !== '攻击后') throw Error('请在攻击后检查倒置或攻击结果。');
        out.gate = gate;
    }
    function text(v) {
        if (typeof v !== 'string' || !v.trim() || v.length > 120) throw Error('请核对执行条件或可选支付说明。');
        return v.trim();
    }
    if (gate === '公开牌顶') {
        if (at !== '攻击时') throw Error('公开己方牌顶仅支持攻击时、触发前。');
        for (const key of [
            'traits',
            'names'
        ]){
            const list = row[key] ?? [];
            if (!Array.isArray(list) || list.length > 10) throw Error('请核对公开牌顶的特征与卡名。');
            if (list.length) out[key] = [
                ...new Set(list.map(text))
            ].sort();
        }
        if (!out.traits && !out.names) throw Error('公开牌顶需要填写角色特征或指定卡名。');
    } else if (traits !== undefined || names !== undefined) throw Error('只有公开牌顶可设置特征或卡名。');
    if (gate === '条件确认') out.checkText = text(checkText);
    else if (checkText !== undefined) throw Error('请把自定义条件设为条件确认。');
    if (payment !== undefined) out.payment = text(payment);
    return out;
}
export function cardEvents(input, type = '角色卡') {
    const timings = type === '事件卡' ? [
        '使用时'
    ] : [
        '登场',
        '高潮放置时',
        '攻击阶段开始',
        '攻击时',
        '攻击后'
    ];
    if (!Array.isArray(input) || input.length > 12) throw Error('每张卡最多配置 12 行效果。');
    if (input.some((r)=>!r || typeof r !== 'object' || Array.isArray(r))) throw Error('每行效果必须为对象。');
    const normalized = input.map(compileAbility).map(normalizeStand);
    checkActions(normalized.filter((row)=>![
            '竖置',
            '公开等级烧',
            '公开潮数烧'
        ].includes(row?.kind)));
    const rows = normalized.map((row)=>{
        const { kind, x, repeat, when, timing, condition, optional, selection, choice, activation } = row;
        if (row.limitPerTurn !== undefined && (![
            '竖置',
            '公开潮数烧',
            '动作组合'
        ].includes(kind) || !Number.isInteger(row.limitPerTurn) || row.limitPerTurn < 1 || row.limitPerTurn > 10)) throw Error('每回合发动上限仅适用于竖置、公开潮数烧或动作组合，须为 1–10 的整数。');
        if (kind === '公开潮数烧') {
            if (type !== '角色卡' || ![
                '攻击时',
                '攻击后'
            ].includes(timing) || when !== '始终' || repeat !== 1 || !Number.isInteger(x) || x < 1 || x > 10 || !Number.isInteger(row.revealCount) || row.revealCount < 1 || row.revealCount > 10 || row.shuffleOwn !== true || typeof condition !== 'string' || condition.length > 200 || typeof optional !== 'boolean' || selection !== undefined || choice !== undefined || activation !== undefined || row.executeAt !== undefined) throw Error('公开潮数烧须填写公开张数、每潮伤害点数，并在公开后将己方牌库洗切。');
            return {
                kind,
                x,
                repeat,
                when,
                timing,
                optional,
                condition: condition.trim(),
                ...execution(row),
                revealCount: row.revealCount,
                shuffleOwn: true,
                ...row.limitPerTurn === undefined ? {} : {
                    limitPerTurn: row.limitPerTurn
                }
            };
        }
        if (row.revealCount !== undefined || row.shuffleOwn !== undefined) throw Error('公开张数与己方洗切字段仅适用于公开潮数烧。');
        if ([
            '竖置',
            '公开等级烧'
        ].includes(kind)) {
            if (type !== '角色卡' || repeat !== 1 || !Number.isInteger(x) || x < 1 || x > 10 || when !== '始终' || typeof condition !== 'string' || condition.length > 200 || typeof optional !== 'boolean' || selection !== undefined || choice !== undefined || activation !== undefined || row.executeAt !== undefined) throw Error('请核对再立、待机或公开等级烧的配置。');
            if (isAttackStand(row)) {
                if (x !== 1 || row.gate !== '正面倒置' || !row.payment || !optional || row.limitPerTurn === undefined || row.standbyName !== undefined || row.noSoulGain !== undefined || row.lookOwnTop !== undefined) throw Error('攻击后竖置须确认战斗对手倒置并填写支付说明及每回合发动上限。');
                return {
                    kind,
                    x,
                    repeat,
                    when,
                    timing,
                    optional,
                    condition: condition.trim(),
                    ...execution(row),
                    limitPerTurn: row.limitPerTurn
                };
            }
            if (kind === '公开等级烧') {
                if (timing !== '攻击时' || row.payment !== undefined || row.gate !== undefined) throw Error('公开等级烧须在攻击时、触发前结算。');
                return {
                    kind,
                    x,
                    repeat,
                    when,
                    timing,
                    optional,
                    condition: condition.trim()
                };
            }
            if (!isStandbyStand(row) || x !== 1 || !optional || typeof row.standbyName !== 'string' || !row.standbyName.trim() || row.standbyName.length > 120 || typeof row.payment !== 'string' || !row.payment.trim() || row.payment.length > 120 || typeof row.noSoulGain !== 'boolean' || typeof row.lookOwnTop !== 'boolean' || row.gate !== undefined) throw Error('待机竖置须填写指定 CX、支付说明及入场效果。');
            return {
                kind,
                x,
                repeat,
                when,
                timing,
                optional,
                condition: condition.trim(),
                payment: row.payment.trim(),
                standbyName: row.standbyName.trim(),
                noSoulGain: row.noSoulGain,
                lookOwnTop: row.lookOwnTop,
                ...row.limitPerTurn === undefined ? {} : {
                    limitPerTurn: row.limitPerTurn
                }
            };
        }
        if (kind === '动作组合' && (!row.actions || row.limitPerTurn !== undefined && ![
            '攻击时',
            '攻击后'
        ].includes(timing))) throw Error('请检查动作组合、发动次数和时机。');
        if (!timings.includes(timing) || kind === '伤害（判定）' || typeof optional !== 'boolean' || typeof condition !== 'string' || condition.length > 200 || !x && kind !== '排潮反洗' || !repeat || [
            '登场',
            '高潮放置时',
            '攻击阶段开始'
        ].includes(timing) && when !== '始终') throw Error('事件时机、条件或数值无效。普通攻击由引擎自动插入。');
        if (choice !== undefined && (!Number.isInteger(choice) || choice < 1 || choice > 6)) throw Error('互斥组选项编号应为 1–6。');
        if (activation !== undefined && (!Number.isInteger(activation) || activation < 1 || activation > 6 || choice !== undefined || kind !== '伤害（不判定）' || ![
            '攻击时',
            '攻击后'
        ].includes(timing) || row.gate !== undefined || row.payment !== undefined)) throw Error('共同发动组仅用于多段固定追加，不可同时配置互斥组、执行条件或分段支付。');
        if (kind === '思出扒底烧' && (timing !== '攻击后' || repeat !== 1)) throw Error('小詠的思出扒底烧只能在攻击后执行一次。');
        return {
            kind,
            x,
            repeat,
            when,
            timing,
            condition: condition.trim(),
            optional,
            ...execution(row),
            ...choice === undefined ? {} : {
                choice
            },
            ...activation === undefined ? {} : {
                activation
            },
            ...kind === '动作组合' ? {
                actions: row.actions,
                ...row.limitPerTurn === undefined ? {} : {
                    limitPerTurn: row.limitPerTurn
                }
            } : {},
            ...selection === undefined ? {} : {
                selection: selectionFor(kind, x, selection)
            }
        };
    });
    for (const id of new Set(rows.map((a)=>a.activation).filter(Boolean))){
        const group = rows.filter((a)=>a.activation === id), first = group[0];
        if (group.length < 2 || rows.lastIndexOf(group.at(-1)) - rows.indexOf(first) + 1 !== group.length || group.some((a)=>a.timing !== first.timing || a.when !== first.when || a.optional !== first.optional || a.condition !== first.condition)) throw Error('共同发动组须至少两行连续追加，并共用选择时机、上一包条件、可选状态和发动前提。');
    }
    for (const id of new Set(rows.map((a)=>a.choice).filter(Boolean))){
        const options = rows.filter((a)=>a.choice === id);
        const first = options[0];
        if (options.length < 2 || options.length > 3 || options.some((a)=>a.timing !== first.timing || a.when !== first.when || a.optional !== first.optional || a.condition !== first.condition)) throw Error('同一互斥组须有 2 或 3 个选项，选择时机、上一包、可选和发动条件须一致。各项执行条件可以不同。');
    }
    rows.forEach((row, i)=>{
        const { sources, entry } = normalized[i];
        checkEntry({
            ...row,
            sources,
            entry
        });
        if (sources) row.sources = [
            ...sources
        ];
        if (entry) row.entry = {
            ...entry
        };
        const conditions = normalized[i].requirements === undefined ? extractRequirements(row.condition) : validatedRequirements(normalized[i].requirements);
        if (conditions.length || normalized[i].requirements !== undefined) row.requirements = conditions;
    });
    for (const key of [
        'activation',
        'choice'
    ]){
        for (const id of new Set(rows.map((r)=>r[key]).filter(Boolean))){
            const group = rows.filter((r)=>r[key] === id);
            if (new Set(group.map((r)=>JSON.stringify([
                    r.requirements ?? [],
                    r.sources
                ]))).size > 1) throw Error('同一效果组的结构化发动前提必须一致。');
        }
    }
    return mapReferences(rows);
}
export function activeCardEvents(rows, enabled = []) {
    if (!Array.isArray(enabled) || enabled.some((i)=>!Number.isInteger(i) || !rows[i])) throw Error('效果编号无效。');
    const active = rows.filter((a, i)=>activationIndices(rows, i).some((j)=>enabled.includes(j)) || !a.choice && !a.condition && !a.optional);
    for (const row of rows){
        if (!row.choice) continue;
        const n = active.filter((a)=>a.choice === row.choice).length;
        if (n > 1) throw Error('同一互斥组只能发动一个选项。');
        if (!n && !row.optional && !row.condition) throw Error('请先选择要发动的互斥效果。');
    }
    return active;
}
export function resolveCard(belief, events, soul, own, filter = []) {
    if (events.some(stagedOnly)) throw Error('延迟或带执行条件的效果请使用分阶段结算。');
    const order = [
        ...events.filter((a)=>a.timing === '攻击时'),
        {
            kind: '伤害（判定）',
            x: soul,
            repeat: 1,
            when: '始终'
        },
        ...events.filter((a)=>a.timing === '攻击后')
    ];
    let nodes = belief.map(({ state, probability })=>({
            s: {
                stock: 0,
                stockCx: 0,
                ...state,
                own,
                last: undefined,
                trace: [],
                damage: [],
                filter,
                bonus: null
            },
            p: probability,
            n: 0
        }));
    let work = 0;
    for (const a of order){
        const skipped = nodes.filter((b)=>a.when !== '始终' && b.s.last !== a.when);
        let active = nodes.filter((b)=>a.when === '始终' || b.s.last === a.when);
        for(let j = 0; j < a.repeat; j++){
            const next = [];
            for (const b of active){
                if (++work > 50000 || next.length > 50000) throw Error('卡片效果分支过多，请缩短方案。');
                if (b.s.clock >= 28) next.push(b);
                else next.push(...move(b, a));
            }
            active = merge(next);
        }
        nodes = merge([
            ...skipped,
            ...active
        ]);
    }
    const groups = new Map();
    for (const { s, p } of nodes){
        const { trace, damage, filter: _, bonus, own: pool, last, ...state } = s;
        const observation = trace.join(' / ') + (s.clock >= 28 ? '（斩杀）' : '');
        const key = JSON.stringify([
            observation,
            bonus
        ]);
        if (!groups.has(key)) groups.set(key, {
            observation,
            bonus: bonus ?? null,
            damage: damage,
            pool,
            probability: 0,
            belief: []
        });
        const group = groups.get(key);
        group.probability += p;
        group.belief.push({
            state,
            probability: p
        });
    }
    for (const g of groups.values())for (const b of g.belief)b.probability /= g.probability;
    return [
        ...groups.values()
    ];
}
