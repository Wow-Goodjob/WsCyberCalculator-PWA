import { template, shortcut, regionStep, operations as zoneOps } from './zones.js';
import { describesCard } from './identity.js';
import { isDeepStrictEqual } from './storage.js';
import { selectionFor } from './selection.js';
export { zoneOps };
const assert = (ok, reason)=>{
    if (!ok) throw Error('动作组合：' + reason);
};
function fields(v, allowed) {
    assert(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((k)=>allowed.includes(k)), '未知字段或动作格式错误。');
}
function integer(v, min = 1, max = 10) {
    assert(Number.isInteger(v) && Number(v) >= min && Number(v) <= max, '数值须为 ' + min + '–' + max + ' 的整数。');
}
export function validateProgram(input) {
    let size = 0;
    const refs = new Map();
    function bind(key, source) {
        assert(typeof key === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,23}$/.test(key) && ![
            'constructor',
            'prototype',
            '__proto__'
        ].includes(key) && !refs.has(key), '绑定名称无效或重复。');
        refs.set(key, source);
    }
    function visit(v, depth) {
        assert(++size <= 120 && depth <= 8, '最多 120 个节点，嵌套最多 8 层。');
        assert(v && typeof v === 'object' && !Array.isArray(v), '节点须为对象。');
    }
    function filter(f, d, source) {
        visit(f, d);
        fields(f, [
            'type',
            'names',
            'traits',
            'minLevel',
            'maxLevel',
            'not',
            'all',
            'any'
        ]);
        assert(Object.keys(f).length, '筛选条件不能为空。');
        if (f.type !== undefined) assert([
            'CX',
            '角色卡',
            '事件卡'
        ].includes(f.type) && (source === 'self' || source === 'hand' || f.type === 'CX'), '该区域缺少指定卡种明细。');
        for (const k of [
            'names',
            'traits'
        ])if (f[k] !== undefined) assert((source === 'self' || source === 'hand') && Array.isArray(f[k]) && f[k].length && f[k].length <= 10 && f[k].every((s)=>typeof s === 'string' && s.trim() && s.length <= 160), '卡名或特征须使用己方卡组明细。');
        for (const k of [
            'minLevel',
            'maxLevel'
        ])if (f[k] !== undefined) {
            assert([
                'self',
                'clock',
                'hand'
            ].includes(source), '此区域不支持等级筛选。');
            integer(f[k], 0, 9);
        }
        if (f.not !== undefined) filter(f.not, d + 1, source);
        for (const k of [
            'all',
            'any'
        ])if (f[k] !== undefined) {
            assert(Array.isArray(f[k]) && f[k].length && f[k].length <= 8, '筛选组须有 1–8 项。');
            f[k].forEach((a)=>filter(a, d + 1, source));
        }
    }
    function expr(v, d) {
        if (typeof v === 'number') {
            integer(v, 0, 50);
            return;
        }
        visit(v, d);
        if ('ref' in v) {
            fields(v, [
                'ref',
                'stat',
                'filter'
            ]);
            const source = refs.get(v.ref);
            assert(source && source !== 'hidden' && [
                'count',
                'sumLevel',
                'maxLevel',
                'sumSoul'
            ].includes(v.stat), '引用了未定义的结果或统计类型。');
            assert(v.stat !== 'sumSoul' || source === 'hand', '魂值合计需要手牌明细。');
            assert(source !== 'size' || v.stat === 'count', '区域快照只支持统计张数。');
            assert(v.stat === 'count' || [
                'self',
                'clock',
                'hand'
            ].includes(source), '该结果没有等级明细。');
            if (v.filter !== undefined) {
                assert(source !== 'memory' && source !== 'size', '思出计数不能筛选卡片。');
                filter(v.filter, d + 1, source);
            }
            return;
        }
        fields(v, [
            'op',
            'args'
        ]);
        assert([
            'add',
            'sub',
            'mul',
            'min',
            'max'
        ].includes(v.op) && Array.isArray(v.args) && v.args.length === 2, '算式只接受两个参数的加、减、乘、最小值或最大值。');
        v.args.forEach((x)=>expr(x, d + 1));
    }
    function test(t, d) {
        visit(t, d);
        if ('not' in t) {
            fields(t, [
                'not'
            ]);
            test(t.not, d + 1);
            return;
        }
        for (const k of [
            'all',
            'any'
        ])if (k in t) {
            fields(t, [
                k
            ]);
            assert(Array.isArray(t[k]) && t[k].length && t[k].length <= 8, '逻辑组须有 1–8 项。');
            t[k].forEach((x)=>test(x, d + 1));
            return;
        }
        fields(t, [
            'left',
            'right',
            'cmp'
        ]);
        assert([
            '==',
            '!=',
            '>',
            '>=',
            '<',
            '<='
        ].includes(t.cmp), '未知比较符。');
        expr(t.left, d + 1);
        expr(t.right, d + 1);
    }
    function sequence(nodes, d) {
        assert(Array.isArray(nodes) && nodes.length && nodes.length <= 24, '每组须有 1–24 个动作。');
        const before = new Map(refs);
        const packets = new Map();
        function packet(key) {
            const item = packets.get(key);
            if (!item) throw Error('没有可用的牌组 ' + key + '，请核对是否已移动或选过。');
            return item;
        }
        function policy(a) {
            assert([
                '我方',
                '对手'
            ].includes(a.chooser), '选牌或排序须指定执行方。');
            if (a.strategy !== undefined) assert([
                '留潮在控室',
                '让潮回牌库'
            ].includes(a.strategy), '选牌策略无效。');
        }
        function checkRef(from) {
            fields(from, [
                'ref'
            ]);
            return packet(from.ref);
        }
        let needsShuffle = false;
        function clearPackets() {
            assert(!needsShuffle, '放入牌库后须明确洗切对手牌库。');
            assert([
                ...packets.values()
            ].every((p)=>p.room), '查看过的牌须在同一组内全部移回或送往目标区域。');
            packets.clear();
        }
        for (const a of nodes){
            visit(a, d);
            const shuffles = a.op === 'shuffle' && a.side === 'opponent';
            if (needsShuffle && !shuffles) assert(a.op === 'move' && typeof a.from === 'object' && a.to === '牌库', '放入牌库后须立即洗切对手牌库。');
            if (shuffles) needsShuffle = false;
            if (!regionStep(a) && !shuffles || [
                'look',
                'snapshot'
            ].includes(a.op) || a.op === 'select' && typeof a.from === 'string') clearPackets();
            switch(a.op){
                case 'countMarkers':
                    fields(a, [
                        'op',
                        'distinct',
                        'bind'
                    ]);
                    assert(typeof a.distinct === 'boolean', '请指定指示物是否按不同卡名计数。');
                    bind(a.bind, 'size');
                    break;
                case 'countZone':
                    fields(a, [
                        'op',
                        'zone',
                        'link',
                        'distinct',
                        'bind'
                    ]);
                    assert(a.zone === '思出区' && typeof a.distinct === 'boolean', '请指定思出区及是否按卡名去重。');
                    if (a.link !== undefined) assert(typeof a.link === 'string' && a.link.trim() && a.link.length <= 120, '请填写 LINK 名称。');
                    bind(a.bind, 'size');
                    break;
                case 'snapshot':
                    fields(a, [
                        'op',
                        'zone',
                        'bind'
                    ]);
                    assert([
                        '库存',
                        '控室',
                        '牌库'
                    ].includes(a.zone) && !packets.size, '请在分牌前记录区域张数。');
                    bind(a.bind, 'size');
                    break;
                case 'look':
                    fields(a, [
                        'op',
                        'from',
                        'count',
                        'viewer',
                        'mode',
                        'bind'
                    ]);
                    integer(a.count);
                    assert([
                        '对手牌顶',
                        '对手牌底'
                    ].includes(a.from) && [
                        '我方',
                        '对手'
                    ].includes(a.viewer) && [
                        '必须',
                        '至多'
                    ].includes(a.mode), '请先处理上一组牌，再核对查看位置、查看者和数量限制。');
                    bind(a.bind, a.viewer === '我方' ? 'opponent' : 'hidden');
                    packets.set(a.bind, {
                        room: false,
                        ordered: true,
                        hidden: a.viewer === '对手',
                        max: a.count
                    });
                    break;
                case 'select':
                    {
                        fields(a, [
                            'op',
                            'from',
                            'count',
                            'bind',
                            'rest',
                            'chooser',
                            'mode',
                            'target',
                            'strategy'
                        ]);
                        policy(a);
                        const src = a.from === '控室' ? {
                            room: true,
                            ordered: false,
                            hidden: false,
                            max: 50
                        } : checkRef(a.from);
                        if (a.from !== '控室') packets.delete(a.from.ref);
                        const variable = typeof a.count === 'object';
                        if (variable) {
                            assert(src.room && a.mode === '至多', '动态选牌只支持从对手控室选择至多 X 张。');
                            expr(a.count, d + 1);
                        } else integer(a.count, a.target === '仅潮' && src.room ? 0 : 1, src.room ? 10 : src.max);
                        assert([
                            '必须',
                            '至多'
                        ].includes(a.mode) && [
                            '任意',
                            '仅潮',
                            '仅非潮'
                        ].includes(a.target), '请核对选牌数量和允许的卡种。');
                        assert(!src.hidden || a.chooser === '对手', '不能从仅对手看到的牌中由我方选牌。');
                        for (const k of [
                            a.bind,
                            a.rest
                        ]){
                            bind(k, src.hidden ? 'hidden' : 'opponent');
                            packets.set(k, {
                                ...src,
                                ordered: false,
                                max: k === a.bind && !variable ? a.count : src.max
                            });
                        }
                        break;
                    }
                case 'order':
                    {
                        fields(a, [
                            'op',
                            'ref',
                            'chooser',
                            'strategy'
                        ]);
                        policy(a);
                        const src = packet(a.ref);
                        assert(!src.hidden || a.chooser === '对手', '我方不能排列仅对手查看的牌。');
                        src.ordered = true;
                        break;
                    }
                case 'damage':
                    fields(a, [
                        'op',
                        'points',
                        'times'
                    ]);
                    expr(a.points, d + 1);
                    if (a.times !== undefined) expr(a.times, d + 1);
                    break;
                case 'reveal':
                    {
                        assert([
                            'self',
                            'opponent'
                        ].includes(a.side) && [
                            'deckTop',
                            'deckBottom',
                            'hand'
                        ].includes(a.zone), '公开须明确 side（self/opponent）与 zone（deckTop/deckBottom/hand）。');
                        if (a.zone === 'hand') {
                            fields(a, [
                                'op',
                                'side',
                                'zone',
                                'count',
                                'bind',
                                'mode',
                                'filter',
                                'chooser'
                            ]);
                            if (a.count !== 'all') integer(a.count);
                            assert(a.mode === undefined || [
                                'choose',
                                'random'
                            ].includes(a.mode), '手牌公开方式无效。');
                            assert(a.chooser === undefined || a.mode !== 'random' && a.count !== 'all' && [
                                'self',
                                'opponent'
                            ].includes(a.chooser), '随机或全手牌公开无需指定选牌方。');
                            if (a.count === 'all') assert(a.mode === undefined, '公开全部手牌请省略 mode。');
                            if (a.filter !== undefined) {
                                assert(a.mode !== 'random' && a.count !== 'all', '随机或全手牌公开请在统计时筛选。');
                                filter(a.filter, d + 1, 'hand');
                            }
                            bind(a.bind, 'hand');
                        } else {
                            fields(a, [
                                'op',
                                'side',
                                'zone',
                                'count',
                                'bind'
                            ]);
                            if (typeof a.count === 'number') integer(a.count);
                            else expr(a.count, d + 1);
                            bind(a.bind, a.side === 'self' ? 'self' : 'opponent');
                        }
                        break;
                    }
                case 'shuffle':
                    fields(a, [
                        'op',
                        'side'
                    ]);
                    assert([
                        'self',
                        'opponent'
                    ].includes(a.side), '洗切对象无效。');
                    break;
                case 'move':
                    if (typeof a.from === 'object') {
                        fields(a, [
                            'op',
                            'from',
                            'to'
                        ]);
                        const src = checkRef(a.from);
                        assert([
                            '控室',
                            '对手牌顶',
                            '对手牌底',
                            '库存',
                            '牌库'
                        ].includes(a.to), '不支持此移动目的地。');
                        if ([
                            '对手牌顶',
                            '对手牌底'
                        ].includes(a.to)) assert(src.ordered || src.max <= 1, '放回多张选牌前须配置 order。');
                        packets.delete(a.from.ref);
                        needsShuffle = a.to === '牌库';
                        break;
                    }
                    if (a.from === '库存' || a.to === '库存') {
                        fields(a, [
                            'op',
                            'from',
                            'to',
                            'count'
                        ]);
                        clearPackets();
                        if (a.from === '库存') {
                            needsShuffle = a.to === '牌库';
                            assert(a.count === 'all' && [
                                '控室',
                                '牌库'
                            ].includes(a.to), '库存只能全部进入控室或牌库。');
                        } else {
                            assert([
                                '对手牌顶',
                                '对手牌底'
                            ].includes(a.from), '库存须从牌顶或牌底补充。');
                            expr(a.count, d + 1);
                        }
                        break;
                    }
                    fields(a, [
                        'op',
                        'from',
                        'to',
                        'count',
                        'bind'
                    ]);
                    expr(a.count, d + 1);
                    assert([
                        '对手牌顶',
                        '对手牌底'
                    ].includes(a.from) && [
                        '控室',
                        '时计'
                    ].includes(a.to), '当前移动支持对手牌顶或牌底进入控室或时计。');
                    if (a.to === '时计') assert(a.from === '对手牌顶' && (a.count === 1 || a.bind === undefined && typeof a.count === 'object'), '直接进时计仅支持牌顶，动态张数不可绑定等级。');
                    if (a.bind !== undefined) bind(a.bind, a.to === '时计' ? 'clock' : 'opponent');
                    break;
                case 'remember':
                    fields(a, [
                        'op',
                        'bind'
                    ]);
                    bind(a.bind, 'memory');
                    break;
                case 'if':
                    fields(a, [
                        'op',
                        'test',
                        'then',
                        'else'
                    ]);
                    test(a.test, d + 1);
                    sequence(a.then, d + 1);
                    if (a.else !== undefined) sequence(a.else, d + 1);
                    break;
                case 'repeat':
                    fields(a, [
                        'op',
                        'times',
                        'actions'
                    ]);
                    expr(a.times, d + 1);
                    sequence(a.actions, d + 1);
                    break;
                case 'zone':
                    fields(a, [
                        'op',
                        'operation',
                        'count',
                        'selection'
                    ]);
                    assert(zoneOps.includes(a.operation), '未知区域操作。');
                    integer(a.count, a.operation === '排潮反洗' ? 0 : 1);
                    if ([
                        '洗费',
                        '摇匀'
                    ].includes(a.operation)) assert(a.count === 1, '库存操作的 count 必须为 1。');
                    selectionFor(a.operation, a.count, a.selection);
                    break;
                case 'stand':
                    fields(a, [
                        'op'
                    ]);
                    assert(d === 0 && nodes.length === 1, '竖置须独立登记。');
                    break;
                case 'standby':
                    fields(a, [
                        'op',
                        'cx',
                        'noSoulGain',
                        'lookOwnTop'
                    ]);
                    assert(d === 0 && nodes.length === 1 && typeof a.cx === 'string' && a.cx.trim() && typeof a.noSoulGain === 'boolean' && typeof a.lookOwnTop === 'boolean', '请核对待机竖置字段。');
                    break;
                default:
                    throw Error('动作组合：未知动作 ' + String(a.op).slice(0, 50));
            }
        }
        clearPackets();
        refs.clear();
        for (const [k, v] of before)refs.set(k, v);
    }
    sequence(input, 0);
    function budget(nodes) {
        return nodes.reduce((sum, a)=>sum + 1 + (a.op === 'if' ? Math.max(budget(a.then), budget(a.else ?? [])) : a.op === 'repeat' ? (typeof a.times === 'number' ? a.times : 10) * budget(a.actions) : 0), 0);
    }
    assert(budget(input) <= 100, '动作展开后最多 100 步。');
    return structuredClone(input);
}
export function filterKey(f) {
    return JSON.stringify(f);
}
export function matchesFilter(f, c) {
    return (!f.type || c.type === (f.type === 'CX' ? '高潮卡' : f.type)) && (!f.names || f.names.some((ref)=>describesCard(ref, c))) && (!f.traits || f.traits.some((t)=>c.traits.includes(t))) && (f.minLevel === undefined || (c.level ?? 0) >= f.minLevel) && (f.maxLevel === undefined || (c.level ?? 0) <= f.maxLevel) && (!f.not || !matchesFilter(f.not, c)) && (!f.all || f.all.every((k)=>matchesFilter(k, c))) && (!f.any || f.any.some((k)=>matchesFilter(k, c)));
}
function matchesFact(f, c) {
    if (c.card) return matchesFilter(f, c.card);
    if (c.hits) return c.hits.includes(filterKey(f));
    return (!f.type || f.type === 'CX' && c.cx) && (f.minLevel === undefined || c.level >= f.minLevel) && (f.maxLevel === undefined || c.level <= f.maxLevel) && (!f.not || !matchesFact(f.not, c)) && (!f.all || f.all.every((k)=>matchesFact(k, c))) && (!f.any || f.any.some((k)=>matchesFact(k, c)));
}
export function amount(v, vars) {
    if (typeof v === 'number') return v;
    if ('ref' in v) {
        const cards = vars[v.ref];
        if (!Array.isArray(cards)) throw Error('动作缺少已观察结果 ' + v.ref);
        const found = v.filter ? cards.filter((c)=>matchesFact(v.filter, c)) : cards;
        if (v.stat === 'count') return found.length;
        if (v.stat === 'sumSoul') return found.reduce((n, c)=>n + c.card.soul, 0);
        if (found.some((c)=>c.level === undefined)) throw Error('需要卡片等级明细。');
        return v.stat === 'sumLevel' ? found.reduce((n, c)=>n + c.level, 0) : Math.max(0, ...found.map((c)=>c.level));
    }
    const [a, b] = v.args.map((x)=>amount(x, vars));
    const result = {
        add: a + b,
        sub: a - b,
        mul: a * b,
        min: Math.min(a, b),
        max: Math.max(a, b)
    }[v.op];
    if (!Number.isSafeInteger(result)) throw Error('动作算式超出安全整数范围。');
    return result;
}
export function satisfied(test, vars) {
    if ('all' in test) return test.all.every((t)=>satisfied(t, vars));
    if ('any' in test) return test.any.some((t)=>satisfied(t, vars));
    if ('not' in test) return !satisfied(test.not, vars);
    const a = amount(test.left, vars), b = amount(test.right, vars);
    return ({
        '==': a === b,
        '!=': a !== b,
        '>': a > b,
        '>=': a >= b,
        '<': a < b,
        '<=': a <= b
    })[test.cmp];
}
export function programNeeds(actions) {
    const filters = new Map();
    let self = false, levels = false, opponentLevels = false;
    function walk(o) {
        if (!o || typeof o !== 'object') return;
        if (o.side === 'self' && (o.op === 'reveal' && o.zone !== 'hand' || o.op === 'shuffle')) self = true;
        if (o.op === 'move' && o.to === '时计' && o.bind) opponentLevels = true;
        if (o.stat && o.stat !== 'count') levels = true;
        if (o.filter) filters.set(filterKey(o.filter), o.filter);
        for (const child of Object.values(o))walk(child);
    }
    walk(actions);
    return {
        self,
        levels,
        filters,
        opponentLevels
    };
}
const countCx = {
    ref: 'cards',
    stat: 'count',
    filter: {
        type: 'CX'
    }
};
const sumLevel = {
    ref: 'cards',
    stat: 'sumLevel'
};
const hasCx = {
    left: countCx,
    cmp: '>',
    right: 0
};
const bottom = (count)=>({
        op: 'move',
        from: '对手牌底',
        to: '控室',
        count,
        bind: 'cards'
    });
const shot = (bind)=>({
        op: 'move',
        from: '对手牌顶',
        to: '时计',
        count: 1,
        ...bind ? {
            bind: 'cards'
        } : {}
    });
export function containsLegacyZone(list) {
    return list.some((a)=>a.op === 'zone' || a.op === 'if' && (containsLegacyZone(a.then) || containsLegacyZone(a.else ?? [])) || a.op === 'repeat' && containsLegacyZone(a.actions));
}
function expandRegions(list) {
    return list.flatMap((a)=>{
        if (a.op === 'zone') {
            const steps = template(a.operation, a.count, a.selection);
            return list.length === 1 ? steps : [
                {
                    op: 'repeat',
                    times: 1,
                    actions: steps
                }
            ];
        }
        if (a.op === 'if') return [
            {
                ...a,
                then: expandRegions(a.then),
                ...a.else ? {
                    else: expandRegions(a.else)
                } : {}
            }
        ];
        if (a.op === 'repeat') return [
            {
                ...a,
                actions: expandRegions(a.actions)
            }
        ];
        return [
            a
        ];
    });
}
export function actionsOf(row) {
    if (row.actions) return expandRegions(row.actions);
    const { kind, x, repeat } = row;
    let nodes;
    switch(kind){
        case '伤害（不判定）':
            return [
                {
                    op: 'damage',
                    points: x,
                    ...repeat > 1 ? {
                        times: repeat
                    } : {}
                }
            ];
        case '公开等级烧':
            return [
                {
                    op: 'reveal',
                    side: 'self',
                    zone: 'deckTop',
                    count: 1,
                    bind: 'cards'
                },
                {
                    op: 'damage',
                    points: {
                        op: 'add',
                        args: [
                            sumLevel,
                            x
                        ]
                    }
                }
            ];
        case '公开潮数烧':
            return [
                {
                    op: 'reveal',
                    side: 'self',
                    zone: 'deckTop',
                    count: row.revealCount,
                    bind: 'cards'
                },
                {
                    op: 'shuffle',
                    side: 'self'
                },
                {
                    op: 'damage',
                    points: x,
                    times: countCx
                }
            ];
        case '竖置':
            return row.timing === '待机登场' ? [
                {
                    op: 'standby',
                    cx: row.standbyName,
                    noSoulGain: row.noSoulGain,
                    lookOwnTop: row.lookOwnTop
                }
            ] : [
                {
                    op: 'stand'
                }
            ];
        case '扒底烧':
            nodes = [
                bottom(x),
                {
                    op: 'damage',
                    points: countCx
                }
            ];
            break;
        case '高级扒底烧':
            nodes = [
                bottom(x),
                {
                    op: 'damage',
                    points: 1,
                    times: countCx
                }
            ];
            break;
        case '毛球':
            nodes = [
                bottom(5),
                {
                    op: 'if',
                    test: hasCx,
                    then: [
                        {
                            op: 'damage',
                            points: 1
                        }
                    ]
                }
            ];
            break;
        case '思出扒底烧':
            nodes = [
                {
                    op: 'remember',
                    bind: 'memory'
                },
                bottom({
                    ref: 'memory',
                    stat: 'count'
                }),
                {
                    op: 'if',
                    test: hasCx,
                    then: [
                        {
                            op: 'damage',
                            points: x
                        }
                    ]
                }
            ];
            break;
        case '射血':
            nodes = [
                shot(false)
            ];
            break;
        case '射血烧':
            nodes = [
                shot(true),
                {
                    op: 'damage',
                    points: {
                        op: 'add',
                        args: [
                            sumLevel,
                            1
                        ]
                    }
                }
            ];
            break;
        default:
            if (!zoneOps.includes(kind)) throw Error('无法转换旧效果：' + kind);
            nodes = template(kind, x, row.selection);
    }
    return repeat === 1 ? nodes : [
        {
            op: 'repeat',
            times: repeat,
            actions: nodes
        }
    ];
}
export function storedAbility(row) {
    const { kind, x, repeat, selection, standbyName, noSoulGain, lookOwnTop, revealCount, shuffleOwn, actions, ...meta } = row;
    return {
        ...meta,
        actions: actionsOf(row)
    };
}
export function explicitSources(v) {
    if (Array.isArray(v)) return v.map(explicitSources);
    if (!v || typeof v !== 'object') return v;
    if (v.op === 'reveal' && v.side === undefined && v.zone === undefined) return {
        ...v,
        side: 'self',
        zone: 'deckTop'
    };
    if (v.op === 'repeat') return {
        ...v,
        actions: explicitSources(v.actions)
    };
    if (v.op === 'if') return {
        ...v,
        then: explicitSources(v.then),
        ...v.else ? {
            else: explicitSources(v.else)
        } : {}
    };
    return v;
}
export function compileAbility(row) {
    if (!row || typeof row !== 'object' || !('actions' in row)) return row;
    fields(row, [
        'timing',
        'when',
        'optional',
        'condition',
        'sources',
        'entry',
        'choice',
        'activation',
        'requirements',
        'gate',
        'traits',
        'names',
        'checkText',
        'executeAt',
        'payment',
        'limitPerTurn',
        'actions',
        'kind',
        'x',
        'repeat'
    ]);
    if (row.kind !== undefined && row.kind !== '动作组合' || row.x !== undefined && row.x !== 1 || row.repeat !== undefined && row.repeat !== 1) throw Error('动作组合不能混入旧版效果数值。');
    const { actions: raw, kind: _, x: __, repeat: ___, ...meta } = row;
    const checked = validateProgram(explicitSources(raw));
    const actions = containsLegacyZone(checked) ? validateProgram(expandRegions(checked)) : checked;
    const [first] = actions;
    function preset(kind, x, extra = {}, repeat = 1) {
        const candidate = {
            ...meta,
            kind,
            x,
            repeat,
            ...extra
        };
        return isDeepStrictEqual(actionsOf(candidate), actions) ? candidate : undefined;
    }
    if (first.op === 'stand' || first.op === 'standby') {
        if (first.op === 'standby' !== (meta.timing === '待机登场')) throw Error('待机登场与竖置动作时机不符。');
        return {
            ...meta,
            kind: '竖置',
            x: 1,
            repeat: 1,
            ...first.op === 'standby' ? {
                standbyName: first.cx,
                noSoulGain: first.noSoulGain,
                lookOwnTop: first.lookOwnTop
            } : {}
        };
    }
    if (first.op === 'damage' && actions.length === 1 && typeof first.points === 'number' && typeof (first.times ?? 1) === 'number' && first.points >= 1 && first.points <= 10 && (first.times ?? 1) >= 1 && (first.times ?? 1) <= 10 && meta.limitPerTurn === undefined) return {
        ...meta,
        kind: '伤害（不判定）',
        x: first.points,
        repeat: first.times ?? 1
    };
    if (first.op === 'reveal' && first.side === 'self' && first.zone === 'deckTop' && typeof first.count === 'number') {
        const last = actions.at(-1);
        if ([
            '攻击时',
            '攻击后'
        ].includes(meta.timing) && last.op === 'damage' && typeof last.points === 'number' && last.points >= 1 && last.points <= 10 && meta.when === '始终' && !meta.choice && !meta.activation && !meta.executeAt) {
            const old = preset('公开潮数烧', last.points, {
                revealCount: first.count,
                shuffleOwn: true
            });
            if (old) return old;
        }
        if (meta.timing === '攻击时' && meta.when === '始终' && !meta.executeAt && !meta.gate && !meta.payment && !meta.choice && !meta.activation && meta.limitPerTurn === undefined && last.op === 'damage' && typeof last.points === 'object' && 'args' in last.points && typeof last.points.args[1] === 'number' && last.points.args[1] > 0 && last.points.args[1] <= 10) {
            const old = preset('公开等级烧', last.points.args[1]);
            if (old) return old;
        }
    }
    const group = first.op === 'repeat' && typeof first.times === 'number' && actions.length === 1 ? first : undefined;
    const body = group?.actions ?? actions, n = Number(group?.times ?? 1), a = body[0];
    if (!meta.limitPerTurn && n >= 1 && n <= 10) {
        const match = shortcut(body);
        if (match) return {
            ...meta,
            ...match,
            repeat: n
        };
        if (a.op === 'zone' && body.length === 1) return {
            ...meta,
            kind: a.operation,
            x: a.count,
            repeat: n,
            selection: a.selection
        };
        if (a.op === 'move' && typeof a.count === 'number' && a.count <= 10) {
            for (const kind of [
                '扒底烧',
                '高级扒底烧',
                '毛球',
                '射血',
                '射血烧'
            ]){
                const old = preset(kind, kind === '毛球' || kind.startsWith('射血') ? 1 : a.count, {}, n);
                if (old) return old;
            }
        }
        if (n === 1 && meta.timing === '攻击后' && a.op === 'remember' && body[2]?.op === 'if' && body[2].then[0]?.op === 'damage' && typeof body[2].then[0].points === 'number') {
            const old = preset('思出扒底烧', body[2].then[0].points, {}, n);
            if (old) return old;
        }
    }
    return {
        ...meta,
        kind: '动作组合',
        x: 1,
        repeat: 1,
        actions
    };
}
