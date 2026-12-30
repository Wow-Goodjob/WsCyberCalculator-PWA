export { recognizeMain } from './main-effects.js';
import { mapReferences } from './identity.js';
import { entryZones, stagedOnly } from './events.js';
import { selectionFor } from './selection.js';
const normalize = (s)=>s.normalize('NFKC').replace(/\s/g, '').replaceAll('最多', '至多').replaceAll('控室', '休息室').replaceAll('牌库', '卡组').replaceAll('(发生伤害取消)', '');
const timingRules = [
    [
        /^此卡从手牌放置到舞台时,/,
        '登场',
        '始终'
    ],
    [
        /^你的攻击阶段开始时,/,
        '攻击阶段开始',
        '始终'
    ],
    [
        /^此卡攻击时,/,
        '攻击时',
        '始终'
    ],
    [
        /^此卡的?攻击结束时,/,
        '攻击后',
        '始终'
    ],
    [
        /^此卡的?攻击造成的伤害(被|未被|没有被)取消时,/,
        '攻击后',
        '取消'
    ]
];
function trigger(line, event) {
    let timing = '使用时', when = '始终', optional = false, body = line;
    const terms = [];
    if (!event) {
        const head = line.match(/^【自】(【CX联动】)?(?:经验|记忆)?(?:\[([^\]]+)\])?/);
        if (!head) return;
        body = line.slice(head[0].length);
        const rule = timingRules.find(([re])=>re.test(body));
        if (!rule) return;
        const matched = body.match(rule[0]);
        timing = rule[1];
        when = matched[1]?.includes('未') || matched[1]?.includes('没有') ? '命中' : rule[2];
        body = body.slice(matched[0].length);
        const cx = body.match(/^你?的?高潮区有「([^」]+)」(?:的话|,([^。]+?)的话),/);
        if (cx) {
            terms.push('联动「' + cx[1] + '」');
            if (cx[2]) {
                if (/对手|伤害|支付|选择|洗切/.test(cx[2])) return;
                terms.push(cx[2]);
            }
            body = body.slice(cx[0].length);
        } else if (head[1]) return;
        if (head[2]) {
            const paid = body.match(/^你可以支付费用。(?:支付了的话|如果这么做的话|这样做的话|如果这样做的话),/);
            if (!paid) return;
            const cost = head[2].match(/^\((\d+)\)(?:(\d+)张手牌放置到休息室)?$/);
            terms.push(head[2] === '此卡思出' ? '将此卡送入思出区' : cost ? '支付 ' + cost[1] + ' 费' + (cost[2] ? '，弃 ' + cost[2] + ' 张手牌' : '') : '支付 ' + head[2]);
            optional = true;
            body = body.slice(paid[0].length);
        }
    }
    if (body.startsWith('你可以')) {
        optional = true;
        body = body.slice(3);
    }
    const condition = terms.join(' · ');
    if (condition.length > 200) return;
    return {
        body,
        base: {
            timing,
            when,
            optional,
            condition,
            repeat: 1
        }
    };
}
function action(raw) {
    const text = raw.replace(/[。.]$/, '').replace(/,那个回合中,此卡的战斗力\+\d+$/, '');
    const hit = text.match(/^(?:你)?(?:给|给予|对)对手造成(?:(10|[1-9])次)?(10|[1-9])点伤害$/);
    if (hit) return {
        kind: '伤害（不判定）',
        x: Number(hit[2]),
        repeat: Number(hit[1] || 1)
    };
    const peek = text.match(/^你?看对手的?卡组顶(至多)?(10|[1-9])张卡,?(?:从中)?选择(至多)?(10|[1-9])张(高潮卡|非高潮卡|卡),?放置到休息室,其余的?卡(.+)$/);
    if (peek) {
        const x = Number(peek[2]), count = Number(peek[4]);
        if (count > x) return;
        const tail = peek[6];
        const kind = /^返回卡组,(?:对手将)?卡组洗切$/.test(tail) ? '假摩卡' : /^(?:按|以)(?:你|自己)?喜欢的顺序(?:放置到|放回|返回)卡组顶$/.test(tail) ? '摩卡' : '';
        if (!kind) return;
        const selection = selectionFor(kind, x, {
            chooser: '我方',
            lookMode: peek[1] ? '至多' : '必须',
            count,
            mode: peek[3] ? '至多' : '必须',
            target: target(peek[5])
        });
        return {
            kind,
            x,
            selection,
            repeat: 1
        };
    }
    const room = text.match(/^(你?从对手的?|对手从自己的?)休息室选择(至多)?(10|[1-9])张(高潮卡|非高潮卡|卡),?(返回卡组,(?:对手将)?卡组洗切|放置到(?:对手的?)?卡组顶)$/);
    if (room) {
        const kind = room[5].endsWith('卡组顶') ? '做顶' : '反洗', x = Number(room[3]);
        const selection = selectionFor(kind, x, {
            chooser: room[1].startsWith('对手') ? '对手' : '我方',
            mode: room[2] ? '至多' : '必须',
            target: target(room[4])
        });
        return {
            kind,
            x,
            selection,
            repeat: 1
        };
    }
    const keep = text.match(/^对手从自己的休息室选择(10|[1-9])张高潮卡,将休息室除(?:那张卡|那些卡|所选的卡)以外的卡全部返回卡组,卡组洗切$/);
    if (keep) return {
        kind: '排潮反洗',
        x: Number(keep[1]),
        repeat: 1
    };
    const stock = text.match(/^对手将自己的(?:费用|库存)(?:区的卡)?全部(返回卡组,卡组洗切|放置到休息室),从自己的卡组顶将相同张数的卡放置到库存区$/);
    if (stock) return {
        kind: stock[1].startsWith('返回') ? '摇匀' : '洗费',
        x: 1,
        repeat: 1
    };
}
function target(s) {
    return s === '高潮卡' ? '仅潮' : s === '非高潮卡' ? '仅非潮' : '任意';
}
const choicePattern = /^你?从以下([23])个效果中选择1个执行[。:]/;
function optionAction(raw, timing) {
    const fields = {};
    let body = raw;
    if (timing === '攻击时' && /^此卡的?攻击结束时,/.test(body)) {
        fields.executeAt = '攻击后';
        body = body.replace(/^此卡的?攻击结束时,/, '');
    }
    const at = fields.executeAt ?? timing;
    if (at === '攻击后') {
        const reverse = body.match(/^此卡正面的角色是【倒置】状态的话,/);
        const result = body.match(/^此卡的?攻击造成的伤害(没有被|未被|被)取消的话,/);
        if (reverse) {
            fields.gate = '正面倒置';
            body = body.slice(reverse[0].length);
        }
        if (result) {
            fields.gate = result[1] === '被' ? '攻击取消' : '攻击命中';
            body = body.slice(result[0].length);
        }
    }
    if (at === '攻击时') {
        const reveal = body.match(/^你公开自己的?卡组顶1张卡。那张卡是((?:《[^》]+》或)*《[^》]+》)的角色卡(?:或「([^」]+)」)?的话,/);
        if (reveal) {
            fields.gate = '公开牌顶';
            fields.traits = [
                ...reveal[1].matchAll(/《([^》]+)》/g)
            ].map((m)=>m[1]).sort();
            if (reveal[2]) fields.names = [
                reveal[2]
            ];
            body = body.slice(reveal[0].length);
        }
    }
    const paid = body.match(/^你可以将自己的?库存区顶(10|[1-9])张卡放置到休息室。(?:这样做|如果这么做|如果这样做)的话,/);
    if (paid && [
        '攻击时',
        '攻击后'
    ].includes(at)) {
        fields.payment = '支付 ' + paid[1] + ' 费';
        body = body.slice(paid[0].length);
    }
    const hand = body.match(/^你?(?:从|将)?(?:(?:自己|你)的?)?手牌(?:中|里)?(?:选择|选)?1张(角色卡|卡)(?:给对手看|公开|亮出)[,。](?:然后,?)?(?:给|给予|对)对手造成X点伤害[。,]X是(?:那张卡|该卡|公开的卡)的等级(?:\+(\d))?。?(?:\(发生伤害取消\))?$/);
    if (hand) {
        const level = {
            ref: 'shown',
            stat: 'sumLevel'
        };
        return {
            ...fields,
            kind: '动作组合',
            x: 1,
            repeat: 1,
            actions: [
                {
                    op: 'reveal',
                    side: 'self',
                    zone: 'hand',
                    mode: 'choose',
                    count: 1,
                    bind: 'shown',
                    ...hand[1] === '角色卡' ? {
                        filter: {
                            type: '角色卡'
                        }
                    } : {}
                },
                {
                    op: 'damage',
                    points: hand[2] ? {
                        op: 'add',
                        args: [
                            level,
                            Number(hand[2])
                        ]
                    } : level
                }
            ]
        };
    }
    const act = action(body);
    return act ? {
        ...act,
        ...fields
    } : undefined;
}
function alternatives(text) {
    const m = text.match(choicePattern);
    if (!m) return [
        text
    ];
    const rest = text.slice(m[0].length).replace(/。$/, '');
    const parts = [
        ...rest.matchAll(/『([^『』]+)』/g)
    ];
    if (parts.length !== Number(m[1]) || parts.map((p)=>p[0]).join('') !== rest) return [];
    return parts.map((p)=>p[1]);
}
export function markerPeek(effect) {
    for (const raw of effect.split(/<br\s*\/?>|\r?\n/i)){
        const m = normalize(raw).match(/^【自】【CX联动】你的攻击阶段开始时,高潮区有「([^」]+)」的话,你可以选择自己的1张「([^」]+)」,将此卡反面朝上放置到那张卡的下方作为指示物。这样做的话,你看对手卡组顶(至多)?(10|[1-9])张卡,?选择(至多)?(10|[1-9])张卡放置到休息室,其余的卡返回卡组,对手将卡组洗切。?$/);
        if (!m || Number(m[6]) > Number(m[4])) continue;
        const x = Number(m[4]);
        const event = {
            timing: '攻击阶段开始',
            kind: '假摩卡',
            x,
            repeat: 1,
            when: '始终',
            optional: true,
            selection: selectionFor('假摩卡', x, {
                chooser: '我方',
                lookMode: m[3] ? '至多' : '必须',
                count: Number(m[6]),
                mode: m[5] ? '至多' : '必须',
                target: '任意'
            }),
            condition: '「' + m[1] + '」联动，将此卡置于「' + m[2] + '」下作为指示物'
        };
        return {
            cx: m[1],
            target: m[2],
            event
        };
    }
}
export function globalSoul(effect) {
    const line = normalize(effect.split(/<br\s*\/?>|\r?\n/i)[0]).split('。')[0].replaceAll('、', ',').replace(/^【永】【LINK】.*?【永】/, '【永】');
    const all = /(?:你|自己)的?(?:全部|所有全部|所有)的?角色卡?|所有你的角色卡?|你的角色卡全部/;
    const permanent = line.startsWith('【永】') && line.slice(3).match(all)?.index === 0;
    const arrival = /^【自】此卡被?从手牌放置[到入]高潮区域?时,/.test(line) && all.test(line);
    if (!permanent && !arrival) return 0;
    const tail = line.split(all)[1];
    const m = tail.match(/^,?(?:在?那个回合中,|该回合中,)?(?:获得)?(?:(?:战斗力|攻击力)\+\d+,)?(?:灵魂值|魂值|灵魂|魂)\+([12])$/);
    return m ? Number(m[1]) : 0;
}
function arrivalBurn(line) {
    const hit = line.match(/^【自】此卡从([^,。]+?)放置到舞台的(?:回合中|回合里),此卡攻击时,(你可以)?((?:你)?(?:给|给予|对)对手造成.+)$/);
    if (!hit) return;
    const sources = hit[1].split(/[或、]/).map((s)=>s.replace('休息室', '控室'));
    if (!sources.every((s)=>entryZones.includes(s))) return;
    const damage = action(hit[3]);
    if (!damage) return;
    return {
        ...damage,
        timing: '攻击时',
        when: '始终',
        optional: !!hit[2],
        condition: '本回合从' + sources.join('或') + '登场',
        sources
    };
}
function climaxTrigger(line) {
    const match = line.match(/^【自】(?:【CX联动】)?(?:记忆)?(?:\[\((\d+)\)(?:(\d+)张手牌放置到休息室)?\])?(?:思出区有此卡,)?(?:你的等级在([0-3])级以上的话,)?你(?:的)?(?:「([^」]+)」|高潮卡)(?:被)?放置到高潮区时,(.*)$/);
    if (!match) return;
    const [, stock, hand, minLevel, cx, rest] = match;
    let body = rest;
    if (stock) {
        const paid = body.match(/^你可以支付费用。(?:如果这么做的话|这样做的话|支付了的话),/);
        if (!paid) return;
        body = body.slice(paid[0].length);
    }
    const move = body.match(/^你将此卡放置到舞台前列,/);
    if (!!move !== line.includes('思出区有此卡') || !move && minLevel) return;
    if (move) body = body.slice(move[0].length);
    const optional = !!stock || body.startsWith('你可以');
    const act = action(body.replace(/^你可以/, ''));
    if (!act) return;
    const entry = move ? {
        from: '思出区',
        minLevel: Number(minLevel ?? 0),
        stock: Number(stock ?? 0),
        hand: Number(hand ?? 0)
    } : undefined;
    const condition = [
        cx && '联动「' + cx + '」',
        entry && '思出区 → 前列',
        minLevel && '等级 ≥ ' + minLevel,
        stock && '支付 ' + stock + ' 费',
        hand && '弃 ' + hand + ' 张手牌'
    ].filter(Boolean).join(' · ');
    return {
        ...act,
        timing: '高潮放置时',
        when: '始终',
        condition,
        optional,
        requirements: cx ? [
            {
                kind: 'CX联动',
                name: cx
            }
        ] : [],
        ...entry ? {
            entry
        } : {}
    };
}
export function recognize(effect, type = '角色卡') {
    if (type === '高潮卡') return;
    const rows = [];
    let group = 0;
    for (const raw of effect.split(/<br\s*\/?>|\r?\n/i)){
        const line = normalize(raw);
        if (!line) continue;
        const timed = type === '角色卡' && (arrivalBurn(line) ?? climaxTrigger(line));
        if (timed) {
            rows.push(timed);
            continue;
        }
        const solo = line.match(/^【自】【CX联动】你的攻击阶段开始时,高潮区有「「([^」]+)」」,你有其他「([^」]+)」,你前列没有其他角色的话,那个回合中,此卡获得以下能力。『【自】\[([^\]]+)\]此卡的攻击结束时,你可以支付费用。如果这么做的话,按顺序给予对手造成(.+?)。』/);
        if (solo && type === '角色卡') {
            const [, cx, partner, payment, series] = solo;
            const steps = series.split(/[、,]/).map((s)=>s.match(/^(?:([1-9])次)?([1-9])点(?:伤害)?$/));
            if (steps.some((s)=>!s)) return;
            rows.push({
                kind: '动作组合',
                x: 1,
                repeat: 1,
                timing: '攻击后',
                when: '始终',
                optional: true,
                condition: '攻击阶段开始时，高潮区有「' + cx + '」，你有其他「' + partner + '」，前列没有其他角色；攻击结束时可支付 ' + payment,
                requirements: [
                    {
                        kind: 'CX联动',
                        name: cx
                    },
                    {
                        kind: '前列无其他角色'
                    },
                    {
                        kind: '区域卡名',
                        zone: '舞台',
                        names: [
                            partner
                        ],
                        count: 1
                    }
                ],
                actions: steps.map((s)=>({
                        op: 'damage',
                        points: Number(s[2]),
                        times: Number(s[1] ?? 1)
                    }))
            });
            continue;
        }
        const markerBurn = line.match(/^【自】【CX联动】\[([^\]]*高潮区的1张「([^」]+)」[^\]]*)\]你的攻击阶段开始时,你前列没有其他角色的话,你可以支付费用。如果这么做的话,你从对手的休息室选择至多X张卡返回卡组,对手将卡组洗切,你给对手造成(\d+)次(\d+)点伤害。X是此卡下方(不同卡名的)?(?:指示物|标记)的数量(?:\+(\d+))?。/);
        if (markerBurn && type === '角色卡') {
            const [, cost, cx, times, points, distinct, plus] = markerBurn;
            const n = {
                ref: 'markers',
                stat: 'count'
            };
            rows.push({
                kind: '动作组合',
                x: 1,
                repeat: 1,
                timing: '攻击阶段开始',
                when: '始终',
                optional: true,
                condition: '高潮区有「' + cx + '」 · 前列无其他角色 · ' + cost,
                requirements: [
                    {
                        kind: 'CX联动',
                        name: cx
                    },
                    {
                        kind: '前列无其他角色'
                    }
                ],
                actions: [
                    {
                        op: 'countMarkers',
                        distinct: !!distinct,
                        bind: 'markers'
                    },
                    {
                        op: 'select',
                        from: '控室',
                        chooser: '我方',
                        mode: '至多',
                        target: '任意',
                        bind: 'choose',
                        rest: 'rest',
                        count: plus ? {
                            op: 'add',
                            args: [
                                n,
                                Number(plus)
                            ]
                        } : n
                    },
                    {
                        op: 'move',
                        from: {
                            ref: 'choose'
                        },
                        to: '牌库'
                    },
                    {
                        op: 'shuffle',
                        side: 'opponent'
                    },
                    {
                        op: 'damage',
                        points: Number(points),
                        times: Number(times)
                    }
                ]
            });
            continue;
        }
        const linkReveal = line.match(/^【自】【CX联动】记忆\[1张手牌放置到休息室\]此卡攻击时,高潮区有「([^」]+)」,你其他《([^》]+)》的角色有(\d+)个以上的话,你可以支付费用。如果这么做的话,对手公开自己的?卡组顶X张卡,卡组洗切,将那些卡中高潮卡的数量放置到时计区。X是你思出区拥有不同卡名的持有『【LINK】([^』]+)』的角色卡的数量。$/);
        if (linkReveal && type === '角色卡') {
            const [, cx, trait, n, link] = linkReveal;
            rows.push({
                kind: '动作组合',
                x: 1,
                repeat: 1,
                timing: '攻击时',
                when: '始终',
                optional: true,
                condition: '联动「' + cx + '」 · 其他《' + trait + '》角色至少' + n + '个 · 弃1张手牌',
                requirements: [
                    {
                        kind: 'CX联动',
                        name: cx
                    },
                    {
                        kind: '其他角色特征',
                        trait,
                        count: Number(n)
                    }
                ],
                actions: [
                    {
                        op: 'countZone',
                        zone: '思出区',
                        link,
                        distinct: true,
                        bind: 'x'
                    },
                    {
                        op: 'reveal',
                        side: 'opponent',
                        zone: 'deckTop',
                        count: {
                            ref: 'x',
                            stat: 'count'
                        },
                        bind: 'shown'
                    },
                    {
                        op: 'shuffle',
                        side: 'opponent'
                    },
                    {
                        op: 'move',
                        from: '对手牌顶',
                        to: '时计',
                        count: {
                            ref: 'shown',
                            stat: 'count',
                            filter: {
                                type: 'CX'
                            }
                        }
                    }
                ]
            });
            continue;
        }
        const cxBurn = line.match(/^【自】(【CX联动】)?(?:【一回合(10|[1-9])次】)?此卡(?:的?攻击)?造成的伤害被取消时,(?:你的?高潮区有「([^」]+)」的话,)?(你可以|你)公开自己的?卡组顶(10|[1-9])张卡,卡组洗切,给对手造成X次(10|[1-9])点伤害。X是那些卡中高潮卡的数量。\(公开的卡放回原处。(?:发生伤害取消)?\)$/);
        if (cxBurn && type === '角色卡') {
            if (cxBurn[1] && !cxBurn[3]) return;
            const cx = raw.match(/「([^」]+)」/)?.[1] ?? cxBurn[3];
            rows.push({
                kind: '公开潮数烧',
                x: Number(cxBurn[6]),
                repeat: 1,
                timing: '攻击后',
                when: '始终',
                optional: cxBurn[4] === '你可以',
                condition: cx ? '联动「' + cx + '」' : '',
                gate: cxBurn[2] && !/此卡的?攻击造成的伤害/.test(line) ? '此卡伤害取消' : '攻击取消',
                revealCount: Number(cxBurn[5]),
                shuffleOwn: true,
                ...cxBurn[2] ? {
                    limitPerTurn: Number(cxBurn[2])
                } : {}
            });
            continue;
        }
        const restand = line.match(/^【自】【一回合(10|[1-9])次】\[\((\d+)\)([^\]]*)\]此卡的战斗对手【倒置】时,你可以支付费用。如果这么做的话,此卡【(?:竖置|直立)】。?$/);
        if (restand && type === '角色卡') {
            rows.push({
                kind: '竖置',
                x: 1,
                repeat: 1,
                timing: '攻击后',
                when: '始终',
                optional: true,
                condition: '',
                gate: '正面倒置',
                limitPerTurn: Number(restand[1]),
                payment: '支付 ' + restand[2] + ' 费' + (restand[3] ? '，' + restand[3] : '')
            });
            continue;
        }
        const standby = line.match(/^【自】【CX联动】\[\((\d+)\)([^\]]*)\]此卡通过「(.+)」的效果放置到舞台时,你可以支付费用。如果这么做的话,此卡【(?:竖置|直立)】。\(通过触发到的「\3」的【待机】的效果放置到舞台时也可以使用\)$/);
        if (standby && type === '角色卡') {
            rows.push({
                kind: '竖置',
                x: 1,
                repeat: 1,
                timing: '待机登场',
                when: '始终',
                optional: true,
                condition: '确认此卡在控室且满足待机登场等级',
                standbyName: standby[3],
                payment: '支付 ' + standby[1] + ' 费' + (standby[2] ? '，' + standby[2] : ''),
                noSoulGain: /此卡从休息室放置到舞台的回合中,此卡不会增加灵魂值/.test(normalize(effect)),
                lookOwnTop: /此卡从休息室放置到舞台时,你看自己卡组顶1张卡,放置到卡组顶或卡组底/.test(normalize(effect))
            });
            continue;
        }
        if (type === '角色卡' && /^【永】舞台的此卡的等级-3。此卡从休息室放置到舞台的回合中,此卡不会增加灵魂值。?$/.test(line) && normalize(effect).includes('【待机】')) continue;
        if (type === '角色卡' && /^【自】此卡从休息室放置到舞台时,你看自己卡组顶1张卡,放置到卡组顶或卡组底,那个回合中,此卡的战斗力\+1000。?$/.test(line) && normalize(effect).includes('【待机】')) continue;
        if (type !== '事件卡' && !/对手|伤害|灵魂|魂值|触发判定|再次攻击|【直立】|【竖置】/.test(line)) continue;
        const parsed = trigger(line, type === '事件卡');
        if (!parsed) return;
        const level = parsed.body.match(/^你公开自己的?卡组顶1张卡,给对手造成X点伤害(?:,那个回合中,此卡的战斗力\+\d+)?。X是公开的卡的等级\+(\d+)。\(高潮卡视为0级。公开的卡放回原处。发生伤害取消\)$/);
        if (level && parsed.base.timing === '攻击时') {
            rows.push({
                ...parsed.base,
                kind: '公开等级烧',
                x: Number(level[1])
            });
            continue;
        }
        const memory = parsed.body.match(/^你将对手的?卡组底X张卡放置到休息室。那些卡中有高潮卡的话,给对手造成(10|[1-9])点伤害。X是你思出区中「一人前の郵便屋になるために」和「“私の罪滅ぼし”小詠」的数量。?$/);
        if (memory && parsed.base.timing === '攻击后' && line.includes('[此卡思出]')) {
            rows.push({
                ...parsed.base,
                kind: '思出扒底烧',
                x: Number(memory[1])
            });
            continue;
        }
        const options = alternatives(parsed.body);
        if (!options.length) return;
        const choice = options.length > 1 ? {
            choice: ++group
        } : {};
        for (const option of options){
            const multi = option.match(/^你?执行以下(?:行动|效果)(10|[1-9])次。『([^『』]+)』。?$/);
            const act = optionAction(multi?.[2] ?? option, parsed.base.timing);
            if (!act) return;
            if (multi) {
                if (stagedOnly(act)) return;
                act.repeat *= Number(multi[1]);
                if (act.repeat > 10) return;
            }
            rows.push({
                ...parsed.base,
                ...act,
                ...choice
            });
        }
    }
    if (rows.length && rows.length <= 12) return rows;
}
export function peekHint(effect) {
    const text = normalize(effect);
    const m = text.match(/你?看对手的?卡组顶(?:至多)?(?:10|[1-9])张卡,?(?:从中)?选择(?:至多)?(?:10|[1-9])张(?:高潮卡|非高潮卡|卡),?放置到休息室,其余的?卡(?:返回卡组,(?:对手将)?卡组洗切|(?:按|以)(?:你|自己)?喜欢的顺序(?:放置到|放回|返回)卡组顶)/);
    if (!m) return;
    const found = action(m[0]);
    if (found) return found.kind + ' ' + found.x + '（部分识别，需核对）';
}
export function checkPrintedChoices(effect, type, rows) {
    const found = recognize(effect, type);
    const printed = found && mapReferences(found);
    rows = mapReferences(rows);
    const openingKeys = (list)=>list.filter((a)=>a.entry || a.sources || a.timing === '高潮放置时').map((a)=>JSON.stringify([
                a.timing,
                a.kind,
                a.x,
                a.repeat,
                a.optional,
                a.sources?.slice().sort(),
                a.entry?.from,
                a.entry?.minLevel,
                a.entry?.stock,
                a.entry?.hand,
                a.requirements
            ])).sort();
    if (printed?.some((a)=>a.entry || a.sources || a.timing === '高潮放置时') && JSON.stringify(openingKeys(printed)) !== JSON.stringify(openingKeys(rows))) throw Error('请核对高潮放置时机、联动费用、登场来源与各段伤害。');
    const key = (a)=>JSON.stringify([
            a.timing,
            a.kind,
            a.x,
            a.repeat,
            a.when,
            a.optional,
            a.executeAt,
            a.gate,
            a.traits,
            a.names,
            a.checkText,
            a.payment,
            a.standbyName,
            a.noSoulGain,
            a.lookOwnTop,
            a.limitPerTurn,
            a.revealCount,
            a.shuffleOwn
        ]);
    if (printed?.some(stagedOnly) && printed.filter(stagedOnly).map(key).sort().join('|') !== rows.filter(stagedOnly).map(key).sort().join('|')) throw Error('请保留原文的选择及执行时机、执行条件、可选支付和数值，可重新解析恢复。');
    const memory = printed?.find((r)=>r.kind === '思出扒底烧');
    if (memory && (rows.length !== 1 || key(rows[0]) !== key(memory))) throw Error('请保留小詠攻击后的可选思出扒底烧及原文伤害点数，可重新解析恢复。');
    if (!printed?.some((r)=>r.choice)) return;
    for (const id of new Set(printed.map((a)=>a.choice).filter(Boolean))){
        const expected = printed.filter((a)=>a.choice === id);
        const actual = rows.filter((a)=>a.choice === id);
        if (expected.map(key).sort().join('|') !== actual.map(key).sort().join('|')) throw Error('请保留原文中的互斥选项及其时机、数值和次数，可重新解析恢复。');
    }
}
