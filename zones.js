import { draw, addClock, withTop, topCards, bottomCards, withBottom } from './engine.js';
import { arrange, choose, selectionFor, isPeek } from './selection.js';
import { amount } from './actions.js';
import { isDeepStrictEqual } from './storage.js';
export const operations = [
    '洗费',
    '摇匀',
    '排潮反洗',
    '反洗',
    '摩卡',
    '假摩卡',
    '做顶'
];
const shuffle = ()=>({
        op: 'shuffle',
        side: 'opponent'
    });
const ref = (ref)=>({
        ref
    });
export function template(kind, x, selection) {
    const rule = selectionFor(kind, x, selection);
    if (kind === '洗费' || kind === '摇匀') return [
        {
            op: 'snapshot',
            zone: '库存',
            bind: 'stock'
        },
        {
            op: 'move',
            from: '库存',
            to: kind === '洗费' ? '控室' : '牌库',
            count: 'all'
        },
        ...kind === '摇匀' ? [
            shuffle()
        ] : [],
        {
            op: 'move',
            from: '对手牌顶',
            to: '库存',
            count: {
                ref: 'stock',
                stat: 'count'
            }
        }
    ];
    if (kind === '排潮反洗') return [
        {
            op: 'select',
            from: '控室',
            count: x,
            chooser: '我方',
            mode: '必须',
            target: '仅潮',
            bind: 'keep',
            rest: 'back'
        },
        {
            op: 'move',
            from: ref('back'),
            to: '牌库'
        },
        shuffle()
    ];
    if (!rule) throw Error('未知区域操作。');
    const { chooser, mode, target } = rule;
    const policy = selection?.strategy ? {
        chooser,
        strategy: selection.strategy
    } : {
        chooser
    };
    const peek = isPeek(kind);
    const actions = [];
    if (peek) actions.push({
        op: 'look',
        from: '对手牌顶',
        viewer: chooser,
        mode: rule.lookMode,
        count: x,
        bind: 'seen'
    });
    actions.push({
        op: 'select',
        from: peek ? ref('seen') : '控室',
        count: rule.count ?? x,
        mode,
        target,
        ...policy,
        bind: 'picked',
        rest: 'rest'
    });
    if (peek) actions.push({
        op: 'move',
        from: ref('picked'),
        to: '控室'
    });
    const packet = peek ? 'rest' : 'picked';
    if (kind === '做顶' || kind === '摩卡') actions.push({
        op: 'order',
        ref: packet,
        ...policy
    }, {
        op: 'move',
        from: ref(packet),
        to: '对手牌顶'
    });
    else actions.push({
        op: 'move',
        from: ref(packet),
        to: '牌库'
    }, shuffle());
    return actions;
}
export function shortcut(body) {
    const first = body[0];
    if (!first || ![
        'snapshot',
        'select',
        'look'
    ].includes(first.op)) return;
    if (first.op === 'select' && typeof first.count !== 'number') return;
    const pick = body.find((a)=>a.op === 'select');
    for (const kind of operations){
        const peek = isPeek(kind);
        if (peek !== (first.op === 'look')) continue;
        const x = first.op === 'look' || first.op === 'select' ? first.count : 1;
        if (typeof x !== 'number' || pick && typeof pick.count !== 'number') continue;
        if (x > 10 || !x && kind !== '排潮反洗') continue;
        const selection = pick && kind !== '排潮反洗' ? {
            chooser: pick.chooser,
            mode: pick.mode,
            target: pick.target,
            ...pick.strategy ? {
                strategy: pick.strategy
            } : {},
            ...first.op === 'look' ? {
                lookMode: first.mode,
                count: pick.count
            } : {}
        } : undefined;
        if (selection && (!pick?.count || pick.count > x)) continue;
        if (!!selection !== [
            '摩卡',
            '假摩卡',
            '反洗',
            '做顶'
        ].includes(kind)) continue;
        if (isDeepStrictEqual(body, template(kind, x, selection))) return {
            kind,
            x,
            selection: isDeepStrictEqual(body, template(kind, x)) ? undefined : selection
        };
    }
}
export function regionStep(a) {
    return [
        'look',
        'select',
        'snapshot',
        'order'
    ].includes(a.op) || a.op === 'move' && (typeof a.from === 'object' || a.from === '库存' || a.to === '库存');
}
export function regionGroup(list) {
    const result = [];
    for (const a of list){
        if (regionStep(a) || a.op === 'shuffle' && a.side === 'opponent') result.push(a);
        else break;
    }
    return result;
}
const facts = (p)=>Array.from({
        length: p.n
    }, (_, i)=>({
            cx: i < p.cx
        }));
const room = (s)=>({
        n: s.room,
        cx: s.roomCx,
        origin: '控室'
    });
const clearOrder = (s)=>({
        ...s,
        top: 0,
        bottom: 0,
        knownTop: undefined,
        knownBottom: undefined
    });
function strategy(chooser, custom) {
    return custom ?? (chooser === '我方' ? '留潮在控室' : '让潮回牌库');
}
function mustGet(b, key) {
    const packet = b.packets.get(key);
    if (!packet) throw Error('未找到可移动的牌组 ' + key);
    return packet;
}
function coalesce(list) {
    const merged = new Map();
    for (const b of list){
        const key = JSON.stringify([
            b.state,
            b.visible,
            b.vars,
            [
                ...b.packets
            ]
        ]);
        const old = merged.get(key);
        if (old) old.weight += b.weight;
        else merged.set(key, b);
        if (merged.size > 12000) throw Error('区域操作分支过多，请减少查看张数。');
    }
    return [
        ...merged.values()
    ];
}
function refresh(b) {
    const s = b.state;
    if (s.deck || s.clock >= 28) return [
        b
    ];
    if (!s.room) return [
        {
            ...b,
            state: {
                ...s,
                clock: 28
            }
        }
    ];
    const next = clearOrder({
        ...s,
        deck: s.room,
        cx: s.roomCx,
        room: 0,
        roomCx: 0
    });
    return draw(next).flatMap((d)=>refresh({
            ...b,
            weight: b.weight * d.probability,
            state: addClock(d.state, String(d.cx))
        }));
}
function look(b, a, ordered) {
    const n = Math.min(b.state.deck, a.count), bottom = a.from === '对手牌底';
    let draws = [
        {
            state: b.state,
            n: 0,
            order: '',
            weight: b.weight
        }
    ];
    for(let i = 0; i < n; i++){
        const next = new Map();
        for (const r of draws)for (const d of draw(r.state, bottom)){
            const order = ordered ? r.order + d.cx : '', hits = r.n + d.cx;
            const key = order || String(hits), old = next.get(key), weight = r.weight * d.probability;
            if (old) old.weight += weight;
            else next.set(key, {
                state: d.state,
                n: hits,
                order,
                weight
            });
        }
        draws = [
            ...next.values()
        ];
    }
    return draws.map((d)=>{
        const packet = {
            n,
            cx: d.n,
            origin: a.from,
            order: ordered && bottom ? [
                ...d.order
            ].reverse().join('') : ordered ? d.order : undefined
        };
        const seen = a.viewer === '我方';
        const result = {
            ...b,
            state: d.state,
            weight: d.weight,
            packets: new Map([
                [
                    a.bind,
                    packet
                ]
            ])
        };
        if (!seen) return result;
        const label = ordered ? '看到 ' + d.order.replaceAll('1', '潮').replaceAll('0', '非') : '看到 ' + d.n + ' 张潮';
        return {
            ...result,
            vars: {
                ...b.vars,
                [a.bind]: facts(packet)
            },
            visible: [
                ...b.visible,
                label
            ]
        };
    });
}
function transfer(s, p, to) {
    if (to === '控室') return {
        ...s,
        room: s.room + p.n,
        roomCx: s.roomCx + p.cx
    };
    if (to === '库存') return {
        ...s,
        stock: s.stock + p.n,
        stockCx: s.stockCx + p.cx
    };
    const next = {
        ...s,
        deck: s.deck + p.n,
        cx: s.cx + p.cx
    };
    if (to === '牌库') return next;
    if (p.n > 1 && !p.order) throw Error('放回牌顶或牌底前请明确排序。');
    const cards = p.order ?? (p.n === 1 ? String(p.cx) : '');
    return to === '对手牌顶' ? withTop(next, cards + topCards(s)) : withBottom(next, [
        ...cards
    ].reverse().join('') + bottomCards(s));
}
export function executeRegion(state, steps, input = {}) {
    let branches = [
        {
            state: {
                stock: 0,
                stockCx: 0,
                ...state
            },
            weight: 1,
            packets: new Map(),
            visible: [],
            vars: input
        }
    ];
    for (const [i, a] of steps.entries()){
        const next = [];
        for (const b of branches){
            const s = b.state;
            if (s.clock >= 28) {
                next.push(b);
                continue;
            }
            if (a.op === 'look') {
                const preserve = steps.slice(i + 1).some((t)=>t.op === 'move' && typeof t.from === 'object' && t.from.ref === a.bind && (t.to === '对手牌顶' || t.to === '对手牌底')) && !steps.slice(i + 1).some((t)=>t.op === 'order' && t.ref === a.bind);
                next.push(...look(b, a, preserve));
                continue;
            }
            if (a.op === 'snapshot') {
                const n = a.zone === '库存' ? s.stock : a.zone === '控室' ? s.room : s.deck;
                next.push({
                    ...b,
                    vars: {
                        ...b.vars,
                        [a.bind]: Array.from({
                            length: n
                        }, ()=>({
                                cx: false
                            }))
                    }
                });
                continue;
            }
            if (a.op === 'shuffle') {
                next.push({
                    ...b,
                    state: clearOrder(s)
                });
                continue;
            }
            const packets = a.op === 'select' && typeof a.from === 'string' ? new Map() : new Map(b.packets);
            if (a.op === 'select') {
                const src = typeof a.from === 'string' ? room(s) : mustGet(b, a.from.ref);
                if (typeof a.from !== 'string') packets.delete(a.from.ref);
                const rule = {
                    chooser: a.chooser,
                    mode: a.mode,
                    target: a.target,
                    strategy: strategy(a.chooser, a.strategy)
                };
                const limit = Math.max(0, amount(a.count, b.vars));
                const selected = choose(rule, limit, src.n, src.cx, src.origin !== '控室');
                const picked = {
                    n: selected.amount,
                    cx: selected.cx,
                    origin: src.origin
                };
                const rest = {
                    n: src.n - picked.n,
                    cx: src.cx - picked.cx,
                    origin: src.origin
                };
                packets.set(a.bind, picked);
                packets.set(a.rest, rest);
                const vars = {
                    ...b.vars
                };
                if (typeof a.from === 'string' || Object.hasOwn(b.vars, a.from.ref)) {
                    vars[a.bind] = facts(picked);
                    vars[a.rest] = facts(rest);
                }
                next.push({
                    ...b,
                    packets,
                    vars
                });
                continue;
            }
            if (a.op === 'order') {
                const src = mustGet(b, a.ref);
                const rule = {
                    chooser: a.chooser,
                    mode: '必须',
                    target: '任意',
                    strategy: strategy(a.chooser, a.strategy)
                };
                packets.set(a.ref, {
                    ...src,
                    order: arrange(rule, src.n, src.cx)
                });
                next.push({
                    ...b,
                    packets
                });
                continue;
            }
            if (typeof a.from === 'object') {
                const src = mustGet(b, a.from.ref);
                packets.delete(a.from.ref);
                const remaining = src.origin === '控室' ? {
                    ...s,
                    room: s.room - src.n,
                    roomCx: s.roomCx - src.cx
                } : s;
                const moved = {
                    ...b,
                    packets,
                    state: transfer(remaining, src, a.to)
                };
                if (src.origin !== '控室' && a.to === '控室' && !b.vars[a.from.ref]) moved.visible = [
                    ...b.visible,
                    '送控室 ' + src.n + ' 张，含 ' + src.cx + ' 张潮'
                ];
                next.push(moved);
                continue;
            }
            if (a.from === '库存') {
                next.push({
                    ...b,
                    state: transfer({
                        ...s,
                        stock: 0,
                        stockCx: 0
                    }, {
                        origin: '库存',
                        n: s.stock,
                        cx: s.stockCx
                    }, a.to)
                });
                continue;
            }
            const n = Math.max(0, amount(a.count, b.vars));
            if (!Number.isSafeInteger(n) || n < 0 || n > 50) throw Error('补库存数量超出上限。');
            let list = [
                b
            ];
            for(let j = 0; j < n; j++){
                list = coalesce(list.flatMap((r)=>r.state.clock >= 28 ? [
                        r
                    ] : draw(r.state, a.from === '对手牌底').flatMap((d)=>refresh({
                            ...r,
                            weight: r.weight * d.probability,
                            state: {
                                ...d.state,
                                stock: r.state.stock + 1,
                                stockCx: r.state.stockCx + d.cx
                            }
                        }))));
            }
            next.push(...list);
        }
        branches = coalesce(next);
    }
    return branches.flatMap((b)=>refresh(b).map((r)=>({
                state: r.state,
                weight: r.weight,
                vars: r.vars,
                visible: r.visible.join(' · ') || '已结算'
            })));
}
