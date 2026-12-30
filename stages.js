import { memoryCount } from './battle.js';
import { drawTriggers, revealCxCounts, segment, triggerFaceKey } from './engine.js';
import { activationIndices, stageEvent, revealKey, isAttackStand } from './events.js';
import { calculateAttackSoul, reversalRate, requirementsMet, greatPerformanceActive } from './battle.js';
import { sameName } from './identity.js';
import { amount, satisfied } from './actions.js';
import { revealTitle, observeOpponent, handOutcomes, decisionSide } from './public-cards.js';
import { observeOwn } from './reveal.js';
import { executeRegion, regionStep, regionGroup, template } from './zones.js';
import { moveObserved } from './events.js';
const damage = (x, phase, damageSource = 'characterAuto')=>({
        kind: 'damage',
        x,
        phase,
        label: phase + ' ' + x + ' 点',
        damageSource
    });
const trigger = (x)=>({
        kind: 'trigger',
        x,
        phase: '触发判定',
        label: '触发判定'
    });
function commands(actions, phase) {
    return actions.map((action)=>({
            kind: 'action',
            phase,
            label: action.op === 'countMarkers' ? '统计本角色指示物' : action.op === 'reveal' ? revealTitle(action) : action.op === 'countZone' ? '统计思出区' + (action.distinct ? '不同卡名' : '张数') : action.op,
            action
        }));
}
function actionProgram(actions, phase) {
    const clear = {
        kind: 'clearVars',
        phase,
        label: '清除本次发动结果'
    };
    return [
        clear,
        ...commands(actions, phase),
        clear
    ];
}
function bounded(n, max) {
    if (!Number.isSafeInteger(n) || n > max) throw Error('动作组合计算结果超出上限 ' + max + '。');
    return Math.max(0, n);
}
const labelOf = (a)=>a.actions ? a.actions.map((n)=>({
            damage: '追加伤害',
            reveal: n.op === 'reveal' ? revealTitle(n) : '公开',
            countMarkers: '统计指示物',
            countZone: '统计思出区',
            shuffle: '洗切',
            if: '条件分支',
            repeat: '重复执行',
            move: '移牌',
            zone: n.op === 'zone' ? n.operation : '',
            remember: '送思出',
            stand: '竖置',
            standby: '待机'
        })[n.op]).join(' → ') : a.kind === '公开潮数烧' ? '公开 ' + a.revealCount + ' 张 · 每潮烧 ' + a.x + ' · 洗切' : (a.kind === '伤害（不判定）' ? '烧' : a.kind) + ([
        '射血',
        '射血烧',
        '毛球',
        '洗费',
        '摇匀'
    ].includes(a.kind) ? '' : ' ' + a.x) + (a.repeat > 1 ? ' × ' + a.repeat : '');
export function program(soul, rows, mode, setupOnly = false) {
    const attack = trigger(soul);
    const title = (a)=>[
            a.executeAt ? '攻击结束时' : '',
            a.checkText || a.gate,
            a.payment,
            labelOf(a)
        ].filter(Boolean).join(' · ');
    const effect = (a)=>{
        const at = a.executeAt ?? a.timing;
        let ops = Array.from({
            length: a.repeat
        }, (_, i)=>{
            const suffix = a.repeat > 1 ? '（第 ' + (i + 1) + '/' + a.repeat + ' 次）' : '';
            const op = a.kind === '公开等级烧' ? {
                kind: 'level',
                phase: at,
                label: '公开己方牌顶 · 等级 + ' + a.x,
                x: a.x
            } : a.kind === '公开潮数烧' ? {
                kind: 'revealCx',
                phase: at,
                label: '公开己方牌顶 ' + a.revealCount + ' 张 · 每潮烧 ' + a.x + ' 点',
                x: a.x,
                revealCount: a.revealCount
            } : a.kind === '伤害（不判定）' ? damage(a.x, at + '追加') : {
                kind: 'event',
                phase: at,
                label: labelOf({
                    ...a,
                    repeat: 1
                }),
                event: {
                    ...a,
                    repeat: 1
                }
            };
            op.label += suffix;
            return op;
        });
        if (a.actions) ops = actionProgram(a.actions, at);
        if (a.payment) ops = [
            {
                kind: 'choice',
                phase: at,
                label: '核对费用 · ' + a.payment,
                options: [
                    {
                        label: '不支付',
                        ops: []
                    },
                    {
                        label: a.payment + '，' + labelOf(a),
                        ops
                    }
                ]
            }
        ];
        if (a.kind === '公开潮数烧' || a.actions) {
            if (!a.choice && mode.auto?.includes(rows.indexOf(a))) ops = [
                {
                    kind: 'choice',
                    phase: at,
                    label: title(a),
                    options: [
                        {
                            label: '不发动',
                            ops: []
                        },
                        {
                            label: '发动' + labelOf(a),
                            ops
                        }
                    ]
                }
            ];
            if (a.limitPerTurn !== undefined) ops = [
                {
                    kind: 'useLimit',
                    phase: at,
                    label: '记录每回合发动次数',
                    effectIndex: rows.indexOf(a),
                    limitPerTurn: a.limitPerTurn,
                    then: ops
                }
            ];
        }
        if (a.gate && a.gate !== '此卡伤害取消') {
            const rate = mode.odds?.[rows.indexOf(a)];
            const reveal = a.gate === '公开牌顶';
            const label = reveal ? '公开牌顶 · ' + [
                ...(a.traits ?? []).map((t)=>'《' + t + '》角色'),
                ...(a.names ?? []).map((n)=>'「' + n + '」')
            ].join(' 或 ') : a.gate === '正面倒置' ? '正面角色是否倒置？' : a.checkText || a.gate;
            ops = [
                {
                    kind: 'check',
                    phase: at,
                    label,
                    then: ops,
                    gate: a.gate,
                    rate: rate === undefined ? undefined : rate / 100,
                    filter: reveal ? revealKey(a) : undefined
                }
            ];
        }
        if (!a.executeAt) return ops;
        ops[0].registered = title(a);
        return [
            {
                kind: 'defer',
                phase: a.timing,
                label: '登记 ' + title(a),
                then: ops
            }
        ];
    };
    if (setupOnly) return rows.flatMap(effect);
    function phase(timing) {
        const ops = [];
        rows.forEach((a, i)=>{
            if (a.timing !== timing) return;
            const atAttackStart = /攻击阶段开始时/.test(a.condition) && !!a.requirements?.length;
            if (a.kind === '公开潮数烧' || a.actions && !a.choice) {
                if (!mode.enabled?.includes(i) && !mode.auto?.includes(i) && (a.condition || a.optional)) return;
                const group = effect(a);
                if (a.gate === '此卡伤害取消') {
                    ops.push({
                        kind: 'guardEffect',
                        phase: '伤害取消时',
                        label: title(a),
                        onCancel: true,
                        requirements: a.requirements,
                        then: group,
                        effectIndex: i,
                        limitPerTurn: a.limitPerTurn
                    });
                    return;
                }
                if (group.length > 1 && (a.requirements?.length || a.when !== '始终')) {
                    ops.push({
                        kind: 'guardEffect',
                        phase: timing,
                        label: labelOf(a),
                        atAttackStart,
                        requirements: a.requirements,
                        when: a.when,
                        then: group
                    });
                } else {
                    group[0] = {
                        ...group[0],
                        atAttackStart,
                        requirements: a.requirements,
                        when: a.when
                    };
                    ops.push(...group);
                }
                return;
            }
            if (isAttackStand(a)) {
                const forced = mode.enabled?.includes(i), auto = mode.auto?.includes(i);
                if (!forced && !auto) return;
                const stand = {
                    kind: 'stand',
                    phase: '攻击后',
                    label: '竖置',
                    effectIndex: i,
                    limitPerTurn: a.limitPerTurn
                };
                const pay = forced ? stand : {
                    kind: 'choice',
                    phase: '攻击后',
                    label: a.payment || '是否发动竖置',
                    options: [
                        {
                            label: '不发动竖置',
                            ops: []
                        },
                        {
                            label: (a.payment || '发动') + ' · 竖置',
                            ops: [
                                stand
                            ]
                        }
                    ]
                };
                ops.push({
                    kind: 'guardStand',
                    phase: '攻击后',
                    label: '每回合最多 ' + a.limitPerTurn + ' 次竖置',
                    effectIndex: i,
                    limitPerTurn: a.limitPerTurn,
                    requirements: a.requirements,
                    then: [
                        {
                            kind: 'check',
                            phase: '攻击后',
                            label: '本次战斗对手是否倒置？',
                            gate: '正面倒置',
                            battleOnly: true,
                            rate: (mode.odds?.[i] ?? 100) / 100,
                            then: [
                                pay
                            ]
                        }
                    ]
                });
                return;
            }
            const indices = a.choice ? rows.flatMap((b, j)=>b.choice === a.choice ? [
                    j
                ] : []) : activationIndices(rows, i);
            if (i !== indices[0]) return;
            const groupOps = (j)=>activationIndices(rows, j).flatMap((k)=>effect(rows[k]));
            const description = indices.map((j)=>title(rows[j])).join(a.activation ? ' → ' : '/');
            if (mode.auto?.includes(i)) {
                const options = (a.activation ? [
                    i
                ] : indices).map((j)=>({
                        label: '发动' + (a.activation ? description : title(rows[j])),
                        ops: groupOps(j),
                        enabled: activationIndices(rows, j)
                    }));
                if (a.optional) options.unshift({
                    label: '不发动' + description,
                    ops: [],
                    enabled: []
                });
                ops.push({
                    kind: 'choice',
                    phase: timing,
                    when: a.when,
                    label: a.condition || '选择效果',
                    options,
                    atAttackStart,
                    requirements: a.requirements
                });
            } else {
                const selected = indices.find((j)=>mode.enabled?.includes(j) || !a.choice && !a.condition && !a.optional);
                if (selected == null) return;
                const group = groupOps(selected);
                if (a.when !== '始终' || a.requirements?.length) ops.push({
                    kind: 'choice',
                    phase: timing,
                    when: a.when,
                    label: labelOf(a),
                    atAttackStart,
                    requirements: a.requirements,
                    options: [
                        {
                            label: labelOf(a),
                            ops: group
                        }
                    ]
                });
                else ops.push(...group);
            }
        });
        return ops;
    }
    return [
        ...phase('攻击时'),
        attack,
        ...phase('攻击后')
    ];
}
const useKey = (target, effectIndex)=>target + ':' + effectIndex;
function canUse(p, target, effectIndex, limit) {
    return limit === undefined || (p.effectUses[useKey(target, effectIndex)] ?? 0) < limit;
}
function canStand(p, target, effectIndex, limit) {
    return !p.remaining.includes(target) && canUse(p, target, effectIndex, limit);
}
function laneOf(p) {
    return p.front?.indexOf(p.current) ?? -1;
}
function targetLaneOf(p) {
    return p.targetLane ?? laneOf(p);
}
function defender(p) {
    return p.opponents?.[targetLaneOf(p)];
}
function damagePrevented(p, op) {
    return op.kind === 'damage' && op.damageSource === 'characterAuto' && p.attackType === '正面' && !!defender(p)?.battleAutoDamageImmune;
}
function frontNames(p) {
    if (!p.battle) return [];
    if (!p.front) return [
        ...p.battle.actors.flatMap((a, i)=>i !== p.current && !p.waiting.includes(i) ? [
                a.code || a.name
            ] : []),
        ...p.battle.own?.otherFront ?? []
    ].filter(Boolean);
    return p.front.flatMap((i, lane)=>i === p.current ? [] : i >= 0 ? [
            p.battle.actors[i]?.code || p.battle.actors[i]?.name || ''
        ] : [
            p.battle.own?.otherFront?.[lane] ?? ''
        ]).filter(Boolean);
}
function ownPowerAtBattle(p) {
    const actor = p.battle?.actors[p.current];
    if (actor?.power == null) return null;
    const c = actor.continuous;
    const names = frontNames(p);
    const back = p.battle?.own?.zones?.filter((z)=>z.zone === '其他舞台' || z.zone === '舞台') ?? [];
    const match = (code)=>p.battle?.own?.stageTraits?.get(code)?.includes(c.trait);
    const active = c && names.filter(match).length + back.reduce((sum, z)=>sum + (match(z.name) ? z.n : 0), 0) >= c.count;
    return actor.power + (actor.markerBonus ?? 0) + (active ? c.power + c.turnPower : 0);
}
function postDamage(p, soul, tail) {
    const battle = p.opponents && p.attackType === '正面' && defender(p);
    const label = battle ? '确认' + (p.greatPerformanceAttack ? '中路大活跃角色' : '对手') + '是否倒置 · 己方 ' + (ownPowerAtBattle(p) ?? '未知') + ' / 对手 ' + (battle.power ?? '未知') : '';
    return [
        damage(soul, '攻击伤害', 'attack'),
        ...battle ? [
            {
                kind: 'battle',
                phase: '战斗判定',
                label
            }
        ] : [],
        ...tail
    ];
}
function ready(p) {
    if (p.belief[0].state.clock >= 28) return {
        ...p,
        ops: [],
        current: -1
    };
    while(p.ops.length){
        const [op, ...tail] = p.ops;
        if (op.setupOwner !== undefined && p.current !== op.setupOwner) p = {
            ...p,
            current: op.setupOwner
        };
        if (op.when && op.when !== '始终' && op.when !== p.last) {
            p = {
                ...p,
                ops: tail
            };
            continue;
        }
        if (op.requirements && !requirementsMet(op.requirements, p.battle?.own, frontNames(p), !!p.battle?.own?.frontComplete)) {
            p = {
                ...p,
                ops: tail
            };
            continue;
        }
        if (op.kind === 'guardEffect') {
            p = {
                ...p,
                ops: [
                    ...op.then,
                    ...tail
                ]
            };
            continue;
        }
        if (op.kind === 'clearVars') {
            p = {
                ...p,
                vars: undefined,
                ops: tail
            };
            continue;
        }
        if (op.kind === 'action') {
            const a = op.action, vars = p.vars ?? {}, phase = op.phase;
            if (a.op === 'countMarkers') {
                const names = p.battle?.actors[p.current]?.markerNames ?? [];
                const n = a.distinct ? new Set(names).size : names.length;
                p = {
                    ...p,
                    vars: {
                        ...vars,
                        [a.bind]: Array.from({
                            length: n
                        }, ()=>({
                                cx: false
                            }))
                    },
                    ops: tail
                };
                continue;
            }
            if (a.op === 'countZone') {
                const n = memoryCount(p.battle?.own, a.link, a.distinct);
                p = {
                    ...p,
                    vars: {
                        ...vars,
                        [a.bind]: Array.from({
                            length: n
                        }, ()=>({
                                cx: false
                            }))
                    },
                    ops: tail
                };
                continue;
            }
            if (a.op === 'reveal' && a.zone !== 'hand' && typeof a.count !== 'number') {
                const count = bounded(amount(a.count, vars), 10);
                if (!count) {
                    p = {
                        ...p,
                        vars: {
                            ...vars,
                            [a.bind]: []
                        },
                        ops: tail
                    };
                    continue;
                }
                const action = {
                    ...a,
                    count
                };
                return {
                    ...p,
                    ops: [
                        {
                            ...op,
                            action,
                            label: revealTitle(action)
                        },
                        ...tail
                    ]
                };
            }
            if (a.op === 'move' && a.to === '时计' && typeof a.count === 'object' && bounded(amount(a.count, vars), 50) === 0) {
                p = {
                    ...p,
                    ops: tail
                };
                continue;
            }
            if (regionStep(a) || a.op === 'reveal' || a.op === 'move') return p;
            if (a.op === 'if') {
                p = {
                    ...p,
                    ops: [
                        ...commands(satisfied(a.test, vars) ? a.then : a.else ?? [], phase),
                        ...tail
                    ]
                };
                continue;
            }
            if (a.op === 'repeat') {
                const n = bounded(amount(a.times, vars), 10);
                p = {
                    ...p,
                    ops: [
                        ...Array.from({
                            length: n
                        }, ()=>commands(a.actions, phase)).flat(),
                        ...tail
                    ]
                };
                continue;
            }
            if (a.op === 'damage') {
                const x = bounded(amount(a.points, vars), 50), n = bounded(amount(a.times ?? 1, vars), 10);
                p = {
                    ...p,
                    ops: [
                        ...Array.from({
                            length: x ? n : 0
                        }, ()=>damage(x, phase + '追加')),
                        ...tail
                    ]
                };
                continue;
            }
            if (a.op === 'shuffle') {
                if (a.side === 'self') {
                    if (!p.pool) throw Error('己方洗切需要启用触发牌库。');
                    p = {
                        ...p,
                        shown: undefined,
                        pool: {
                            ...p.pool,
                            known: [],
                            knownFaces: undefined,
                            topFace: undefined,
                            bottomFaces: undefined
                        },
                        ops: tail
                    };
                } else p = {
                    ...p,
                    belief: p.belief.map((b)=>({
                            ...b,
                            state: {
                                ...b.state,
                                top: 0,
                                bottom: 0,
                                knownTop: undefined,
                                knownBottom: undefined
                            }
                        })),
                    ops: tail
                };
                continue;
            }
            if (a.op === 'remember') {
                const n = (p.belief[0].state.memory ?? 0) + 1;
                p = {
                    ...p,
                    belief: p.belief.map((b)=>({
                            ...b,
                            state: {
                                ...b.state,
                                memory: n
                            }
                        })),
                    vars: {
                        ...vars,
                        [a.bind]: Array.from({
                            length: n
                        }, ()=>({
                                cx: false
                            }))
                    },
                    ops: tail
                };
                continue;
            }
            if (a.op === 'zone') {
                p = {
                    ...p,
                    ops: [
                        ...commands(template(a.operation, a.count, a.selection), phase),
                        ...tail
                    ]
                };
                continue;
            }
            throw Error('该动作需要独立的登场或战斗时机。');
        }
        if (op.kind === 'useLimit') {
            const key = useKey(p.current, op.effectIndex);
            p = canUse(p, p.current, op.effectIndex, op.limitPerTurn) ? {
                ...p,
                ops: [
                    ...op.then,
                    ...tail
                ],
                effectUses: {
                    ...p.effectUses,
                    [key]: (p.effectUses[key] ?? 0) + 1
                }
            } : {
                ...p,
                ops: tail
            };
            continue;
        }
        if (op.kind === 'guardStand') {
            p = {
                ...p,
                ops: canStand(p, p.current, op.effectIndex, op.limitPerTurn) ? [
                    ...op.then,
                    ...tail
                ] : tail
            };
            continue;
        }
        if (op.kind === 'stand') {
            const target = op.target ?? p.current, key = useKey(target, op.effectIndex);
            if (canStand(p, target, op.effectIndex, op.limitPerTurn)) {
                p = {
                    ...p,
                    remaining: [
                        ...p.remaining,
                        target
                    ],
                    effectUses: {
                        ...p.effectUses,
                        [key]: (p.effectUses[key] ?? 0) + 1
                    },
                    ops: tail
                };
            } else p = {
                ...p,
                ops: tail
            };
            continue;
        }
        if (op.kind === 'bottom') {
            const pool = p.pool, key = pool.topFace;
            const bottom = pool.bottomFaces ?? [];
            const allBottom = bottom.length === pool.counts.reduce((a, b)=>a + b, 0);
            p = {
                ...p,
                pool: {
                    ...pool,
                    known: pool.known.slice(1),
                    knownFaces: pool.knownFaces?.slice(1),
                    topFace: undefined,
                    bottomFaces: [
                        ...allBottom ? bottom.slice(1) : bottom,
                        key
                    ]
                },
                ops: tail
            };
            continue;
        }
        if (op.kind === 'peek' && p.pool?.counts.every((n)=>!n)) {
            p = {
                ...p,
                ops: tail
            };
            continue;
        }
        if (op.kind === 'defer') {
            p = {
                ...p,
                ops: [
                    ...tail,
                    ...op.then
                ]
            };
            continue;
        }
        if (op.kind === 'check') {
            const met = p.opponents && op.gate === '正面倒置' ? op.battleOnly ? !!p.battleReversed : !!p.opponents[laneOf(p)]?.reversed : op.gate === '攻击命中' ? p.attackResult === '命中' : op.gate === '攻击取消' ? p.attackResult === '取消' : p.checks && Object.hasOwn(p.checks, op.label) ? p.checks[op.label] : undefined;
            if (met !== undefined) {
                p = {
                    ...p,
                    ops: met ? [
                        ...op.then,
                        ...tail
                    ] : tail
                };
                continue;
            }
        }
        if (op.kind === 'choice' && op.options.length === 1) {
            p = {
                ...p,
                ops: [
                    ...op.options[0].ops,
                    ...tail
                ]
            };
            continue;
        }
        if (op.kind === 'trigger' && !p.pool) {
            p = {
                ...p,
                last: undefined,
                ops: postDamage(p, attackSoul(p, op.x, 0), tail)
            };
            continue;
        }
        if (op.kind === 'damage' && !op.x) {
            p = {
                ...p,
                ops: tail
            };
            continue;
        }
        return p;
    }
    return {
        ...p,
        current: -1,
        cancelEffects: undefined,
        last: undefined,
        attackResult: undefined,
        checks: undefined,
        shown: undefined,
        attackType: undefined,
        battleReversed: undefined,
        targetLane: undefined,
        greatPerformanceAttack: undefined
    };
}
function attackSoul(p, soul, bonus) {
    return calculateAttackSoul(soul, bonus, p.attackType, defender(p), p.noSoul.includes(p.current), p.standbys[p.current]?.printedSoul ?? soul);
}
function handDecision(op) {
    return op?.action?.op === 'reveal' ? decisionSide(op.action) : undefined;
}
function edges(p, includeUnknown = false, resolveDamage = segment) {
    const [op, ...tail] = p.ops;
    if (damagePrevented(p, op)) return [
        {
            value: '封烧',
            label: '封烧生效 · ' + op.x + ' 点伤害未造成',
            weight: 1,
            next: ready({
                ...p,
                ops: tail,
                last: '封烧'
            })
        }
    ];
    if (op.kind === 'choice') return op.options.map((o, i)=>({
            label: o.label,
            value: String(i),
            weight: 1,
            next: ready({
                ...p,
                attackType: o.attackType ?? p.attackType,
                ops: [
                    ...o.ops,
                    ...tail
                ]
            })
        }));
    if (op.kind === 'action' && op.action?.op === 'reveal') {
        const a = op.action, next = tail[0]?.action;
        const resume = (cards)=>({
                ...p,
                vars: {
                    ...p.vars,
                    [a.bind]: cards
                },
                ops: tail
            });
        if (a.zone === 'hand') {
            return handOutcomes(a, p.hands).map(({ cards, ...edge })=>({
                    ...edge,
                    next: ready(resume(cards))
                }));
        }
        if (typeof a.count !== 'number') throw Error('公开张数尚未计算。');
        if (a.side === 'opponent') {
            const mixed = next?.op === 'shuffle' && next.side === 'opponent';
            const groups = new Map();
            for (const b of p.belief)for (const r of observeOpponent(b.state, a.count, a.zone === 'deckBottom', mixed)){
                const g = groups.get(r.value) ?? {
                    label: r.label,
                    weight: 0,
                    cards: r.cards,
                    belief: []
                };
                const w = b.probability * r.weight;
                g.weight += w;
                g.belief.push({
                    state: r.state,
                    probability: w
                });
                groups.set(r.value, g);
            }
            return [
                ...groups
            ].map(([value, g])=>({
                    value,
                    label: g.label,
                    weight: g.weight,
                    next: ready({
                        ...resume(g.cards),
                        belief: g.belief.map((b)=>({
                                ...b,
                                probability: b.probability / g.weight
                            }))
                    })
                }));
        }
        if (!p.pool?.faces) throw Error('组合公开需要导入己方卡组并启用触发。');
        const shuffled = next?.op === 'shuffle' && next.side === 'self';
        return observeOwn(p.shown ? {
            ...p.pool,
            topFace: p.shown
        } : p.pool, a.count, shuffled, a.zone === 'deckBottom').map((r)=>({
                value: r.value,
                label: r.label,
                weight: r.weight,
                next: ready({
                    ...p,
                    pool: r.pool,
                    shown: undefined,
                    vars: {
                        ...p.vars,
                        [a.bind]: r.cards
                    },
                    ops: tail
                })
            }));
    }
    if (op.kind === 'action' && op.action && regionStep(op.action)) {
        const end = p.ops.findIndex((o)=>!o.action);
        const steps = regionGroup((end < 0 ? p.ops : p.ops.slice(0, end)).map((o)=>o.action));
        const tailOps = p.ops.slice(steps.length);
        const results = new Map();
        function addResult(label, s, w, vars, alternative = false) {
            if (!w) return;
            if (s.clock >= 28) label += ' · 斩杀';
            const key = JSON.stringify([
                label,
                vars,
                alternative
            ]);
            const g = results.get(key) ?? {
                weight: 0,
                belief: [],
                vars,
                label,
                alternative
            };
            g.weight += w;
            g.belief.push({
                state: s,
                probability: w
            });
            results.set(key, g);
        }
        for (const b of p.belief)for (const r of executeRegion(b.state, steps, p.vars)){
            const w = r.weight * b.probability;
            addResult(r.visible, r.state, w, r.vars);
            if (includeUnknown && r.visible.startsWith('看到') && !tailOps.some((o)=>o.action && JSON.stringify(o.action).includes('"ref"'))) addResult('查看结果未知', r.state, w, p.vars ?? {}, true);
        }
        return [
            ...results.values()
        ].map((g)=>({
                value: g.label,
                label: g.label,
                weight: g.weight,
                alternative: g.alternative,
                next: ready({
                    ...p,
                    vars: g.vars,
                    ops: tailOps,
                    belief: g.belief.map((b)=>({
                            ...b,
                            probability: b.probability / g.weight
                        }))
                })
            }));
    }
    if (op.kind === 'action' && op.action?.op === 'move' && !regionStep(op.action)) {
        const a = op.action, n = bounded(amount(a.count, p.vars ?? {}), 50);
        const groups = new Map();
        for (const b of p.belief)for (const r of moveObserved(b.state, a.from, a.to, n, !!a.bind)){
            const key = JSON.stringify(r.cards) + (r.state.clock >= 28 ? ':end' : '');
            const g = groups.get(key) ?? {
                weight: 0,
                belief: [],
                cards: r.cards
            };
            const w = r.weight * b.probability;
            g.weight += w;
            g.belief.push({
                state: r.state,
                probability: w
            });
            groups.set(key, g);
        }
        return [
            ...groups
        ].map(([key, g])=>{
            const value = g.cards.map((c)=>c.cx ? 'CX' : c.level === undefined ? '非潮' : 'L' + c.level).join(',') + (key.endsWith(':end') ? ':end' : '');
            return {
                value: value || '0',
                label: a.from + ' → ' + a.to + ' · ' + n + ' 张，含 ' + g.cards.filter((c)=>c.cx).length + ' 张 CX' + (a.to === '时计' && !g.cards[0]?.cx && g.cards[0]?.level !== undefined ? ' · 等级 ' + g.cards[0].level : '') + (key.endsWith(':end') ? ' · 斩杀' : ''),
                weight: g.weight,
                next: ready({
                    ...p,
                    belief: g.belief.map((b)=>({
                            ...b,
                            probability: b.probability / g.weight
                        })),
                    vars: a.bind ? {
                        ...p.vars,
                        [a.bind]: g.cards
                    } : p.vars,
                    ops: tail
                })
            };
        });
    }
    const faceId = triggerFaceKey;
    const faces = ()=>drawTriggers(p.pool).filter((d)=>!p.shown || faceId(d) === p.shown);
    const detail = (mask)=>!mask ? '' : ' · ' + [
            ...mask
        ].map((v, i)=>((p.pool?.filters?.length ?? 0) > 1 ? '条件 ' + (i + 1) : '公开条件') + (v === '1' ? '符合' : '不符')).join(' / ');
    const describeFace = (d)=>'+' + d.bonus + ' 魂' + (d.level === undefined ? '' : ' · ' + d.level + '级') + (d.standby ? ' · ' + d.standby + '【待机】' : '') + (d.cx === undefined ? '' : d.cx ? ' · CX' : ' · 非CX') + detail(d.mask);
    if (op.kind === 'revealCx') {
        if (!p.pool?.faces) throw Error('公开潮数烧需要导入己方卡组并启用触发。');
        const observed = p.shown ? {
            ...p.pool,
            topFace: p.shown
        } : p.pool;
        const shuffled = {
            ...p.pool,
            known: [],
            knownFaces: undefined,
            topFace: undefined,
            bottomFaces: undefined
        };
        return revealCxCounts(observed, op.revealCount).map(({ cx, weight })=>({
                value: String(cx),
                weight,
                label: '公开 ' + cx + ' 张 CX · ' + (cx ? cx + ' 次 ' + op.x + ' 点伤害' : '无追加伤害') + ' · 洗切',
                next: ready({
                    ...p,
                    pool: shuffled,
                    shown: undefined,
                    ops: [
                        ...Array.from({
                            length: cx
                        }, ()=>damage(op.x, '公开潮数烧')),
                        ...tail
                    ]
                })
            }));
    }
    if (op.kind === 'level' || op.kind === 'peek') {
        if (!p.pool?.faces) throw Error('公开等级烧及待机看顶需要导入我方卡组并启用触发。');
        return faces().map((d)=>{
            const key = faceId(d);
            const after = op.kind === 'level' ? [
                damage(d.level + op.x, '公开等级烧'),
                ...tail
            ] : [
                {
                    kind: 'choice',
                    phase: '待机登场',
                    label: '选择己方牌顶位置',
                    options: [
                        {
                            label: '放回牌顶',
                            ops: []
                        },
                        {
                            label: '放到牌底',
                            ops: [
                                {
                                    kind: 'bottom',
                                    phase: '待机登场',
                                    label: '放到底'
                                }
                            ]
                        }
                    ]
                },
                ...tail
            ];
            return {
                value: key,
                label: describeFace(d),
                weight: p.shown ? 1 : d.weight,
                next: ready({
                    ...p,
                    shown: op.kind === 'level' ? key : undefined,
                    pool: op.kind === 'peek' ? {
                        ...p.pool,
                        topFace: key
                    } : p.pool,
                    ops: after
                })
            };
        });
    }
    if (op.kind === 'standby') {
        const options = [
            {
                value: 'skip',
                label: '不发动待机竖置',
                weight: 1,
                next: ready({
                    ...p,
                    ops: tail
                })
            }
        ];
        for (const target of p.waiting){
            const spec = p.standbys[target];
            if (!spec?.enabled || !sameName(spec.row.standbyName, op.standbyName, '高潮卡')) continue;
            const level = p.battle?.actors[target]?.printedLevel, ownLevel = p.battle?.own?.level;
            if (level != null && ownLevel !== undefined && level > ownLevel + 1) continue;
            for (const [slot, old] of p.front.entries()){
                const replacingCurrent = old === p.current;
                const front = p.front.slice();
                front[slot] = target;
                const remaining = p.remaining.filter((i)=>i !== old);
                const waiting = p.waiting.filter((i)=>i !== target);
                if (old >= 0 && p.standbys[old]) waiting.push(old);
                const stand = {
                    kind: 'stand',
                    phase: '待机登场',
                    label: '竖置',
                    target,
                    effectIndex: spec.effectIndex,
                    limitPerTurn: spec.row.limitPerTurn
                };
                const payment = spec.forced ? stand : {
                    kind: 'choice',
                    phase: '待机登场',
                    label: spec.name + ' · ' + spec.row.payment,
                    options: [
                        {
                            label: '不支付，保持横置',
                            ops: []
                        },
                        {
                            label: '支付费用并竖置',
                            ops: [
                                stand
                            ]
                        }
                    ]
                };
                const available = canStand(p, target, spec.effectIndex, spec.row.limitPerTurn);
                const after = [
                    ...available ? [
                        payment
                    ] : [],
                    ...replacingCurrent ? [] : tail
                ];
                const ops = spec.row.lookOwnTop ? [
                    {
                        kind: 'peek',
                        phase: '待机登场',
                        label: spec.name + ' · 查看己方牌顶'
                    },
                    ...after
                ] : after;
                options.push({
                    value: target + ':' + slot,
                    label: spec.name + ' · ' + (old < 0 ? '空前列 ' + (slot + 1) : replacingCurrent ? '替换当前攻击角色（本次普通攻击不结算）' : '替换前列 ' + (slot + 1)),
                    weight: 1,
                    next: ready({
                        ...p,
                        ops,
                        front,
                        waiting,
                        remaining,
                        noSoul: spec.row.noSoulGain ? [
                            ...p.noSoul.filter((i)=>i !== target),
                            target
                        ] : p.noSoul.filter((i)=>i !== target)
                    })
                });
            }
        }
        return options;
    }
    if (op.kind === 'battle') {
        const lane = targetLaneOf(p), enemy = defender(p);
        const ownPower = ownPowerAtBattle(p);
        const rate = reversalRate(ownPower, enemy, p.attackType);
        return [
            true,
            false
        ].flatMap((yes)=>{
            const weight = yes ? rate : 1 - rate;
            if (!weight && !includeUnknown) return [];
            const opponents = p.opponents.slice();
            const newly = yes && !enemy.reversed;
            opponents[lane] = {
                ...enemy,
                reversed: enemy.reversed || yes
            };
            return [
                {
                    value: yes ? '1' : '0',
                    label: yes ? '对手倒置' : enemy.reversed ? '对手已倒置，本次无新增倒置' : '对手未倒置',
                    weight,
                    alternative: !weight,
                    next: ready({
                        ...p,
                        opponents,
                        battleReversed: newly,
                        ops: tail
                    })
                }
            ];
        });
    }
    if (op.kind === 'check') {
        const next = (yes, shown = p.shown)=>ready({
                ...p,
                shown,
                checks: {
                    ...p.checks,
                    [op.label]: yes
                },
                ops: yes ? [
                    ...op.then,
                    ...tail
                ] : tail
            });
        if (op.filter && op.rate === undefined && p.pool?.faces) {
            const i = p.pool?.filters?.indexOf(op.filter) ?? -1;
            if (i < 0) throw Error('请核对我方卡组的公开牌顶条件。');
            return faces().map((d)=>{
                const yes = d.mask[i] === '1';
                return {
                    value: faceId(d),
                    label: (yes ? '符合' : '不符合') + ' · +' + d.bonus + ' 魂' + (d.mask.length > 1 ? detail(d.mask) : ''),
                    weight: p.shown ? 1 : d.weight,
                    next: next(yes, faceId(d))
                };
            });
        }
        const rate = op.rate ?? 1;
        return [
            true,
            false
        ].flatMap((yes)=>{
            const weight = yes ? rate : 1 - rate;
            const label = op.gate === '正面倒置' ? yes ? '已倒置' : '未倒置' : yes ? '符合' : '不符合';
            return weight || includeUnknown ? [
                {
                    value: yes ? '1' : '0',
                    label,
                    weight,
                    next: next(yes),
                    alternative: !weight
                }
            ] : [];
        });
    }
    if (op.kind === 'trigger') {
        const draws = !p.dynamic && !p.shown && !p.remaining.length && !p.pool.faces?.some((f)=>f.level !== undefined || f.standby || f.cx !== undefined) ? drawTriggers({
            counts: p.pool.counts,
            known: p.pool.known
        }) : faces();
        const result = draws.map((d)=>{
            const normal = postDamage(p, attackSoul(p, op.x, d.bonus), tail);
            const canStandby = d.standby && p.waiting.some((i)=>p.standbys[i]?.enabled && sameName(p.standbys[i].row.standbyName, d.standby, '高潮卡'));
            const ops = canStandby ? [
                {
                    kind: 'standby',
                    phase: '触发判定',
                    label: '选择待机登场及前列位置',
                    standbyName: d.standby
                },
                ...normal
            ] : normal;
            return {
                value: faceId(d),
                label: '触发 ' + describeFace(d) + (p.noSoul.includes(p.current) ? ' · 不增加魂' : ''),
                weight: p.shown ? 1 : d.weight,
                next: ready({
                    ...p,
                    pool: d.pool,
                    shown: undefined,
                    last: undefined,
                    ops
                })
            };
        });
        if (!result.length) throw Error('我方牌库不足以完成触发。');
        return result;
    }
    const groups = new Map();
    function add(value, label, state, w, last, ops, alternative = false) {
        if (w <= 0) return;
        if (state.clock >= 28) {
            value += ':end';
            label += ' · 斩杀';
        }
        let g = groups.get(value);
        if (!g) {
            g = {
                label,
                mass: 0,
                states: new Map(),
                last,
                ops,
                alternative
            };
            groups.set(value, g);
        }
        const key = JSON.stringify(state), old = g.states.get(key);
        if (old) old.probability += w;
        else g.states.set(key, {
            state,
            probability: w
        });
        g.mass += w;
    }
    let canceledTail = tail;
    if (op.kind === 'damage' && op.damageSource && p.cancelEffects?.length) {
        const pending = p.cancelEffects.filter((c)=>canUse(p, p.current, c.effectIndex, c.limitPerTurn));
        if (pending.length) {
            const end = op.damageSource === 'attack' ? 0 : tail.findIndex((o)=>o.kind === 'clearVars') + 1;
            canceledTail = [
                ...tail.slice(0, end),
                ...pending,
                ...tail.slice(end)
            ];
        }
    }
    for (const { state, probability } of p.belief){
        if (op.kind === 'damage') {
            for (const b of resolveDamage(state, op.x)){
                const w = probability * b.probability;
                const cancel = b.observation === '取消';
                const detail = cancel && op.x > 1;
                add(detail ? '取消:' + b.revealed : b.observation, detail ? '取消 · 第 ' + b.revealed + ' 张' : b.observation, b.state, w, b.observation, cancel ? canceledTail : tail);
                if (detail && includeUnknown) add('取消:?', '取消 · 翻牌数未知', b.state, w, b.observation, cancel ? canceledTail : tail, true);
            }
        } else {
            for (const b of stageEvent(state, op.event)){
                const ops = b.packets.length ? [
                    ...b.packets.map((x)=>damage(x, op.event.kind + '追加')),
                    ...tail
                ] : tail;
                add(b.visible, b.visible, b.state, probability * b.probability, p.last, ops);
                if (includeUnknown && b.visible.startsWith('看到') && !b.packets.length && [
                    '摩卡',
                    '假摩卡'
                ].includes(op.event.kind)) add('未知', '看到的潮数未知', b.state, probability * b.probability, p.last, ops, true);
            }
        }
    }
    return [
        ...groups
    ].map(([value, g])=>({
            value,
            label: g.label,
            weight: g.mass,
            alternative: g.alternative,
            next: ready({
                ...p,
                last: g.last,
                attackResult: op.phase === '攻击伤害' ? g.last : p.attackResult,
                ops: g.ops,
                belief: [
                    ...g.states.values()
                ].map((b)=>({
                        state: b.state,
                        probability: b.probability / g.mass
                    }))
            })
        }));
}
export function runSetupProgram(state, actions, pool, picks, own, markerNames) {
    const start = ready({
        battle: own || markerNames ? {
            own,
            actors: [
                {
                    name: '前置角色',
                    markerNames
                }
            ]
        } : undefined,
        hands: state.hands,
        belief: [
            {
                state,
                probability: 1
            }
        ],
        last: state.last,
        pool,
        remaining: [],
        current: 0,
        ops: [
            ...actionProgram(actions, '前置'),
            {
                kind: 'finish',
                phase: '前置',
                label: '完成'
            }
        ],
        effectUses: {},
        waiting: [],
        noSoul: [],
        standbys: [],
        dynamic: true,
        attacks: 0
    });
    const todo = [
        {
            position: start,
            weight: 1
        }
    ];
    const result = [];
    let work = 0;
    while(todo.length){
        const { position, weight } = todo.pop();
        if (++work > 100000) throw Error('前置动作组合分支过多。');
        if (!position.ops.length || position.ops[0].kind === 'finish') {
            for (const b of position.belief)result.push({
                state: b.state,
                probability: weight * b.probability,
                pool: position.pool,
                last: position.last
            });
        } else {
            const node = position.ops[0].action;
            let outcomes = edges(position);
            if (node?.op === 'reveal' && decisionSide(node) && outcomes.length > 1) {
                const chosen = picks?.get(node);
                if (chosen === undefined) throw Error('前置公开有多个选择，请先指定要公开的牌。');
                outcomes = [
                    outcomes[chosen]
                ];
            }
            for (const edge of outcomes)todo.push({
                position: edge.next,
                weight: weight * edge.weight
            });
        }
    }
    return result;
}
class SearchTable {
    memo = new Map();
    partial = new Map();
    operationIds = new Map();
    operationCache = new WeakMap();
    signatures = new Map();
    objects = new WeakMap();
    intern(key) {
        let id = this.signatures.get(key);
        if (id === undefined) {
            id = this.signatures.size;
            this.signatures.set(key, id);
        }
        return id;
    }
    queues = new Map();
    damageMemo = new Map();
}
export class SearchSession {
    tables = new Map();
    work = 0;
    hits = 0;
    stop = ()=>false;
    skipped = 0;
    limit;
    deadline = Infinity;
    stopped = false;
    begin(milliseconds = Infinity) {
        this.deadline = performance.now() + milliseconds;
        this.stopped = false;
        this.work = this.hits = this.skipped = 0;
        if ([
            ...this.tables.values()
        ].reduce((n, t)=>n + t.memo.size, 0) > 850000) this.tables.clear();
    }
    constructor(limit){
        this.limit = limit;
    }
    table(signature) {
        let table = this.tables.get(signature);
        if (!table) {
            table = new SearchTable();
            if (this.tables.size < 48) this.tables.set(signature, table);
        }
        return table;
    }
}
export function stagedSolve(prior, programs, steps, pool, fixed = false, standbys = [], battle, opening = [], session = new SearchSession()) {
    const waiting = standbys.flatMap((s, i)=>s?.waiting ? [
            i
        ] : []);
    const initial = programs.flatMap((_, i)=>waiting.includes(i) ? [] : [
            i
        ]);
    const dynamic = !!battle || standbys.some(Boolean) || programs.some((ops)=>ops.some((o)=>o.kind === 'guardStand'));
    const front = battle?.opponents || standbys.some(Boolean) && waiting.length ? Array(3).fill(-1) : undefined;
    if (front) {
        if (initial.length > 3) throw Error('前列战局请设置最多3张起始前列角色，其余选择控室待机候选。');
        for (const i of initial){
            const lane = battle?.actors[i]?.lane;
            if (lane === undefined) continue;
            if (front[lane] !== -1 || battle?.own?.otherFront?.[lane]) throw Error('两张角色不能占用同一个前列位置。');
            front[lane] = i;
        }
        for (const i of initial)if (!front.includes(i)) {
            const lane = front.findIndex((slot, lane)=>slot < 0 && !battle?.own?.otherFront?.[lane]);
            if (lane < 0) throw Error('己方前列位置不足，请核对对位和其他前列角色。');
            front[lane] = i;
        }
    }
    programs = programs.map((ops, i)=>ops.filter((op)=>{
            if (!op.atAttackStart) return true;
            if (waiting.includes(i)) return false;
            const others = initial.filter((j)=>i !== j).map((j)=>battle?.actors[j]?.code || battle?.actors[j]?.name || '#' + j);
            others.push(...(battle?.own?.otherFront ?? []).filter(Boolean));
            return requirementsMet(op.requirements, battle?.own, others, !!battle?.own?.frontComplete);
        }).map((op)=>op.atAttackStart ? {
                ...op,
                requirements: undefined
            } : op));
    const extraAttacks = programs.reduce((total, ops)=>total + ops.reduce((sum, op)=>sum + (op.kind === 'guardStand' ? op.limitPerTurn ?? 0 : 0), 0), 0);
    const standbyCount = front ? pool?.faces?.filter((f)=>f.standby).reduce((n, f)=>n + f.n, 0) ?? 0 : 0;
    if (pool && pool.counts.reduce((a, b)=>a + b, 0) < initial.length + extraAttacks + standbyCount) throw Error('我方牌库不足以完成可能的额外攻击，目前暂不模拟我方刷新。');
    const ids = programs.map((ops)=>JSON.stringify(ops)).map((s, _, a)=>a.indexOf(s));
    const hasGreatPerformance = !!battle?.opponents?.[1]?.greatPerformance;
    const staticLanes = !standbys.some(Boolean) && !hasGreatPerformance;
    const hasBattleShields = battle?.opponents?.some((o)=>o?.battleAutoDamageImmune);
    const table = session.table(JSON.stringify([
        programs,
        standbys,
        fixed,
        dynamic,
        battle?.own,
        !staticLanes ? battle : [
            battle?.actors.map(({ lane, ...a })=>a),
            !!hasBattleShields
        ],
        prior[0]?.state.hands
    ], (_, v)=>v instanceof Map ? [
            ...v
        ] : v));
    const actorTypes = programs.map((_, i)=>{
        const actor = battle?.actors[i];
        const enemy = battle?.opponents?.[front?.indexOf(i) ?? -1];
        return JSON.stringify([
            ids[i],
            actor?.name,
            actor?.power,
            actor?.markerBonus,
            actor?.continuous,
            actor?.markerNames,
            actor?.attackMode,
            enemy?.level,
            enemy?.power,
            !!enemy?.battleAutoDamageImmune
        ]);
    }).map((s)=>table.intern(s));
    function actorKey(p, i) {
        const uses = Object.entries(p.effectUses).filter(([key])=>key.startsWith(i + ':')).map(([key, n])=>[
                key.split(':')[1],
                n
            ]).sort();
        const reversed = p.opponents?.[p.front.indexOf(i)]?.reversed;
        return table.intern(JSON.stringify([
            actorTypes[i],
            uses,
            reversed
        ]));
    }
    const onCancel = programs.map((ops)=>ops.filter((o)=>o.onCancel));
    const main = programs.map((ops)=>ops.filter((o)=>!o.onCancel));
    const start = (p, i)=>{
        const next = {
            ...p,
            current: i,
            remaining: p.remaining.filter((j)=>j !== i),
            ops: main[i],
            cancelEffects: onCancel[i],
            last: undefined,
            attackResult: undefined,
            checks: undefined,
            shown: undefined,
            attacks: p.attacks + 1,
            battleReversed: undefined,
            attackType: undefined,
            targetLane: undefined,
            greatPerformanceAttack: undefined
        };
        if (!p.opponents) return ready(next);
        if (greatPerformanceActive(p.opponents)) return ready({
            ...next,
            attackType: '正面',
            targetLane: 1,
            greatPerformanceAttack: true
        });
        const target = defender(next), mode = p.battle.actors[i]?.attackMode ?? '正面';
        if (!target) return ready({
            ...next,
            attackType: '直接'
        });
        if (mode !== '自动') return ready({
            ...next,
            attackType: mode
        });
        return ready({
            ...next,
            ops: [
                {
                    kind: 'choice',
                    phase: '攻击宣言',
                    label: '选择攻击方式',
                    options: [
                        {
                            label: '正面攻击' + (target.battleAutoDamageImmune ? ' · 对手封烧' : ''),
                            attackType: '正面',
                            ops: []
                        },
                        {
                            label: '侧面攻击 · 减 ' + target.level + ' 魂',
                            attackType: '侧面',
                            ops: []
                        }
                    ]
                },
                ...next.ops
            ]
        });
    };
    const hands = prior[0]?.state.hands;
    const states = hands ? prior.map((b)=>{
        const { hands: _, ...state } = b.state;
        return {
            ...b,
            state
        };
    }) : prior;
    let pos = {
        hands,
        belief: states,
        pool,
        current: -1,
        remaining: initial,
        ops: opening,
        effectUses: {},
        waiting,
        front,
        noSoul: standbys.flatMap((s, i)=>s?.fromWaiting && s.row.noSoulGain ? [
                i
            ] : []),
        standbys,
        dynamic,
        attacks: 0,
        battle,
        opponents: battle?.opponents
    };
    if (opening.length) pos = ready(pos);
    const log = [];
    for (const step of steps){
        if (pos.belief[0].state.clock >= 28) throw Error('已斩杀，不能继续结算。');
        if (pos.current === -1 && step.kind === 'start' && pos.remaining.includes(step.index)) {
            pos = start(pos, step.index);
            log.push(pos.greatPerformanceAttack ? '宣言攻击 · 大活跃强制正面攻击中路' : '宣言攻击');
            continue;
        }
        const op = pos.ops[0];
        if (!op || step.index !== pos.current || op.kind !== step.kind) throw Error('当前步骤与记录的时机不符。');
        const edge = edges(pos, true).find((e)=>e.value === step.value);
        if (!edge) throw Error('该结算结果与当前战局不符。');
        log.push((op.kind === 'choice' ? op.phase : op.label) + ' · ' + edge.label);
        pos = edge.next;
    }
    const { queues, operationIds, operationCache, damageMemo, memo } = table;
    function operationId(op) {
        let id = operationCache.get(op);
        if (id !== undefined) return id;
        const signature = JSON.stringify(op);
        id = operationIds.get(signature);
        if (id === undefined) {
            id = operationIds.size;
            operationIds.set(signature, id);
        }
        operationCache.set(op, id);
        return id;
    }
    function queueInfo(ops) {
        const signature = ops.map(operationId).join(',');
        const cached = queues.get(signature);
        if (cached) return cached;
        const info = {
            id: queues.size,
            last: false,
            attackResult: false,
            checks: false,
            battle: false,
            attackType: false,
            ownDeck: false,
            actor: false
        };
        function visit(items) {
            for (const op of items){
                if (op.kind === 'action') {
                    info.ownDeck = true;
                    info.actor = true;
                    info.attackType = true;
                }
                if (op.when && op.when !== '始终') info.last = true;
                if (op.gate === '攻击命中' || op.gate === '攻击取消') info.attackResult = true;
                if (op.kind === 'check') info.checks = true;
                if (op.battleOnly) info.battle = true;
                if (op.kind === 'trigger' || op.kind === 'battle') info.attackType = true;
                if ([
                    'trigger',
                    'battle',
                    'stand',
                    'standby',
                    'guardStand',
                    'revealCx'
                ].includes(op.kind) || op.limitPerTurn !== undefined || op.gate === '正面倒置' || op.requirements?.length) info.actor = true;
                if (hasBattleShields && (op.damageSource === 'characterAuto' || op.kind === 'level' || op.kind === 'revealCx' || op.kind === 'event')) {
                    info.actor = true;
                    info.attackType = true;
                }
                if ([
                    'trigger',
                    'level',
                    'revealCx',
                    'peek',
                    'bottom',
                    'stand',
                    'standby',
                    'guardStand'
                ].includes(op.kind) || op.filter) info.ownDeck = true;
                if (op.then) visit(op.then);
                for (const option of op.options ?? [])visit(option.ops);
            }
        }
        visit(ops);
        queues.set(signature, info);
        return info;
    }
    function stateKey(s) {
        const b = s;
        return [
            s.deck,
            s.cx,
            s.room,
            s.roomCx,
            s.clock,
            s.clock >= 21 ? 0 : s.clockCards.replaceAll('0', '').length,
            s.knownTop ?? '0'.repeat(s.top ?? 0),
            s.knownBottom ?? s.bottom ?? 0,
            s.memory ?? 0,
            b.stock,
            b.stockCx,
            b.levels
        ];
    }
    function objectKey(obj, signature) {
        let id = table.objects.get(obj);
        if (id === undefined) {
            id = table.intern(JSON.stringify(signature()));
            table.objects.set(obj, id);
        }
        return id;
    }
    const deckKey = (s)=>objectKey(s, ()=>stateKey(s));
    function resolveDamage(s, x) {
        const key = x + ':' + deckKey(s);
        const cached = damageMemo.get(key);
        if (cached) return cached;
        const result = segment(s, x);
        if (damageMemo.size < 20000) damageMemo.set(key, result);
        return result;
    }
    function positionKey(p) {
        const info = queueInfo(p.cancelEffects?.length ? [
            ...p.ops,
            ...p.cancelEffects
        ] : p.ops);
        const remaining = p.remaining.map((i)=>dynamic ? staticLanes ? actorKey(p, i) : i : ids[i]);
        if (!fixed) remaining.sort();
        const pool = (p.remaining.length || info.ownDeck) && p.pool ? objectKey(p.pool, ()=>p.pool) : undefined;
        const belief = objectKey(p.belief, ()=>p.belief.map((b)=>[
                    deckKey(b.state),
                    b.probability
                ]).sort((a, b)=>a[0] - b[0] || a[1] - b[1]));
        let actorState;
        if (dynamic) {
            if (staticLanes) actorState = [
                p.current < 0 || !info.actor ? undefined : actorKey(p, p.current),
                info.actor && p.remaining.includes(p.current)
            ];
            else {
                const active = new Set([
                    ...p.remaining,
                    ...p.waiting,
                    p.current
                ]);
                const uses = Object.entries(p.effectUses).filter(([key])=>active.has(Number(key.split(':')[0]))).sort();
                const reversed = p.opponents?.map((o, i)=>p.waiting.length || active.has(p.front[i]) || hasGreatPerformance && i === 1 ? o?.reversed : undefined);
                actorState = [
                    p.current,
                    uses,
                    p.front,
                    p.waiting.slice().sort(),
                    p.noSoul.filter((i)=>active.has(i)).sort(),
                    reversed,
                    p.targetLane
                ];
            }
        }
        const pending = p.cancelEffects?.length ? [
            ids[p.current],
            p.cancelEffects.map((c)=>p.effectUses[useKey(p.current, c.effectIndex)] ?? 0)
        ] : undefined;
        return JSON.stringify([
            remaining,
            p.vars,
            pending,
            dynamic ? [
                actorState,
                info.attackType ? p.attackType : undefined,
                info.battle ? p.battleReversed : undefined
            ] : undefined,
            info.id,
            info.last ? p.last : undefined,
            info.attackResult ? p.attackResult : undefined,
            p.shown,
            info.checks ? p.checks : undefined,
            pool,
            belief
        ]);
    }
    const miss = {
        lo: 0,
        hi: 0
    }, win = {
        lo: 1,
        hi: 1
    }, unknown = {
        lo: 0,
        hi: 1
    };
    const workLimit = session.limit ?? (dynamic ? 1650000 : 220000);
    let work = 0, complete = true;
    function value(p, alpha = 0, beta = 1) {
        if (p.belief[0].state.clock >= 28) return win;
        if (!p.ops.length && !p.remaining.length) return miss;
        const op = p.ops[0];
        if (op?.kind === 'battle' || op?.kind === 'trigger' && p.shown || op?.kind === 'check' && !op.filter && (op.rate === undefined || op.rate === 0 || op.rate === 1)) {
            const transitions = edges(p, false, resolveDamage);
            if (transitions.length === 1 && transitions[0].weight === 1) return value(transitions[0].next, alpha, beta);
        }
        const key = positionKey(p);
        const cached = memo.get(key);
        if (cached !== undefined) {
            session.hits++;
            return {
                lo: cached,
                hi: cached
            };
        }
        const previous = table.partial.get(key);
        if (previous && (previous.hi <= alpha || previous.lo >= beta)) return previous;
        if (work >= allowance || session.stopped) return previous ?? unknown;
        if ((work & 127) === 0 || work === 1) {
            if (session.stop()) throw Error('已取消本次推荐。');
            if (performance.now() >= session.deadline) {
                session.stopped = true;
                return previous ?? unknown;
            }
        }
        work += p.belief.length;
        session.work += p.belief.length;
        let lo = 0, hi = 0;
        const side = handDecision(op), minimize = side === 'opponent';
        const decision = !op || !!side || op.kind === 'choice' || op.kind === 'standby';
        if (decision) {
            if (minimize) lo = hi = 1;
            const alternatives = [];
            if (!op) {
                const seen = new Set();
                for (const i of p.remaining){
                    const id = dynamic ? staticLanes ? actorKey(p, i) : i : ids[i];
                    if (seen.has(id)) continue;
                    seen.add(id);
                    alternatives.push(start(p, i));
                    if (fixed) break;
                }
            } else for (const edge of edges(p, false, resolveDamage))alternatives.push(edge.next);
            const preferred = previous?.pick ?? 0;
            if (preferred > 0 && preferred < alternatives.length) [alternatives[0], alternatives[preferred]] = [
                alternatives[preferred],
                alternatives[0]
            ];
            let pick = preferred;
            for(let i = 0; i < alternatives.length; i++){
                const r = value(alternatives[i], minimize ? alpha : Math.max(alpha, lo), minimize ? Math.min(beta, hi) : beta);
                if (minimize ? r.hi < hi : r.lo > lo) pick = i === 0 ? preferred : i === preferred ? 0 : i;
                lo = minimize ? Math.min(lo, r.lo) : Math.max(lo, r.lo);
                hi = minimize ? Math.min(hi, r.hi) : Math.max(hi, r.hi);
                if (i + 1 < alternatives.length && (minimize ? hi <= alpha : lo >= beta)) {
                    session.skipped += alternatives.length - i - 1;
                    if (minimize) lo = 0;
                    else hi = 1;
                    break;
                }
            }
            if (lo !== hi && table.partial.size < 40000) table.partial.set(key, {
                lo,
                hi,
                pick
            });
        } else {
            const branches = edges(p, false, resolveDamage);
            let left = branches.reduce((sum, b)=>sum + b.weight, 0);
            for(let i = 0; i < branches.length; i++){
                const { weight, next } = branches[i];
                if (weight <= 0) continue;
                left -= weight;
                const r = value(next, (alpha - hi - left) / weight, (beta - lo) / weight);
                lo += weight * r.lo;
                hi += weight * r.hi;
                if (i + 1 < branches.length && (hi + left < alpha - 1e-12 || lo > beta + 1e-12)) {
                    session.skipped += branches.length - i - 1;
                    hi += Math.max(0, left);
                    break;
                }
            }
        }
        lo = Math.min(1, Math.max(previous?.lo ?? 0, lo));
        hi = Math.max(lo, Math.min(previous?.hi ?? 1, hi));
        if (lo === hi) {
            table.partial.delete(key);
            if (memo.size < 750000) memo.set(key, lo);
        } else if (table.partial.size < 40000 && !decision) table.partial.set(key, {
            lo,
            hi
        });
        return {
            lo,
            hi
        };
    }
    function seed() {
        if (pos.ops.length || pos.remaining.length < 2 || session.limit !== undefined || session.stopped) return;
        const queue = new Set();
        for (const i of pos.remaining){
            const id = dynamic ? staticLanes ? actorKey(pos, i) : i : ids[i];
            if (queue.has(id)) continue;
            queue.add(id);
            allowance = Math.min(workLimit, work + 2500);
            value(start(pos, i));
        }
        allowance = workLimit;
    }
    let allowance = workLimit;
    function score(p) {
        const { lo, hi } = value(p);
        if (hi > lo) complete = false;
        return {
            probability: lo,
            upper: hi
        };
    }
    function inspect(p) {
        const options = edges(p, true).map((e)=>({
                value: e.value,
                label: e.label,
                ...score(e.next),
                likelihood: e.weight,
                alternative: e.alternative
            }));
        const chooser = handDecision(p.ops[0]);
        const chosen = options.reduce((a, b)=>(chooser === 'opponent' ? a.upper - b.upper : b.probability - a.probability) > 1e-12 ? b : a);
        return {
            options,
            chosen,
            chooser
        };
    }
    function render() {
        const lethal = pos.belief[0].state.clock >= 28;
        const op = pos.ops[0];
        const pending = pos.ops.slice(1).flatMap((o)=>o.registered ? [
                o.registered
            ] : []);
        const stage = op ? {
            index: pos.current,
            kind: op.kind,
            label: op.label,
            phase: op.phase,
            pending,
            greatPerformanceAttack: pos.greatPerformanceAttack,
            ...score(pos),
            ...inspect(pos)
        } : undefined;
        if (stage && damagePrevented(pos, op)) stage.label += ' · 对手封烧生效';
        if (stage && op.action?.op === 'reveal' && op.action.side === 'self' && op.action.zone === 'deckTop') stage.label = '公开己方牌顶 ' + op.action.count + ' 张 · 选择实际结果';
        if (stage && op.action) {
            const a = op.action;
            if (regionStep(a)) stage.label = a.op === 'look' ? a.viewer + '查看' + a.from + ' ' + a.count + ' 张' : '结算区域操作';
            else if (a.op === 'move') stage.label = a.from + ' → ' + a.to + ' · ' + amount(a.count, pos.vars ?? {}) + ' 张';
        }
        if (stage && op.kind === 'revealCx' && pos.pool) {
            const count = Math.min(op.revealCount, pos.pool.counts.reduce((sum, n)=>sum + n, 0));
            stage.label = '公开己方牌顶 ' + count + ' 张 · 每潮烧 ' + op.x + ' 点 · 公开后洗切';
        }
        if (stage && op.event?.kind === '思出扒底烧') stage.label = '此卡进入思出区后，扒底 ' + ((pos.belief[0].state.memory ?? 0) + 1) + ' 张 · 有潮烧 ' + op.event.x;
        if (stage && op.options?.some((o)=>o.ops.some((t)=>t.event?.kind === '思出扒底烧'))) stage.label += ' · 发动后 X = ' + ((pos.belief[0].state.memory ?? 0) + 1);
        const ranking = lethal || op ? [] : pos.remaining.map((index)=>{
            const next = start(pos, index), first = next.ops[0];
            const decision = first?.kind === 'choice' && [
                '攻击时',
                '攻击宣言'
            ].includes(first.phase) ? inspect(next) : undefined;
            const variant = Number(decision?.chosen.value ?? 0);
            const option = decision ? first.options[variant] : undefined;
            const attackType = option?.attackType ?? next.attackType;
            const target = defender(next);
            const laneLabel = [
                '左路',
                '中路',
                '右路'
            ][laneOf(next)];
            const boardLabel = pos.opponents && attackType ? laneLabel + ' · ' + (next.greatPerformanceAttack ? '大活跃 · 强制正面攻击中路' : attackType + '攻击') + (attackType === '侧面' ? ' · 减 ' + (target?.level ?? 0) + ' 魂' : attackType === '直接' ? next.noSoul.includes(index) ? ' · 不增加魂值' : ' · 加 1 魂' : target?.battleAutoDamageImmune ? ' · 对手封烧' : '') : '';
            const preview = programs[index].map((o)=>o.kind === 'trigger' ? pos.pool ? '触发判定 → 攻击 ' + attackSoul({
                    ...next,
                    attackType
                }, o.x, 0) + ' + 触发魂' : '攻击 ' + attackSoul({
                    ...next,
                    attackType
                }, o.x, 0) : o.kind === 'choice' ? o.options?.some((v)=>v.ops.some((t)=>t.kind === 'trigger')) ? '攻击时选追加 → ' + (pos.pool ? '触发判定 → ' : '') + '攻击 ' + o.options[0].ops[0].x : o.phase + (o.options?.length === 1 ? '条件效果' : '选效果') : o.label).join(' → ');
            return {
                index,
                ...score(next),
                variant,
                label: option?.label,
                enabled: option?.enabled,
                preview: [
                    boardLabel,
                    preview
                ].filter(Boolean).join(' · '),
                alternatives: decision?.options.map((o, i)=>({
                        label: o.label,
                        variant: i,
                        probability: o.probability,
                        upper: o.upper
                    }))
            };
        }).sort((a, b)=>b.probability - a.probability || a.index - b.index);
        return {
            ranking,
            stage,
            log,
            lethal,
            complete,
            belief: pos.belief,
            pool: pos.pool,
            fixedContinuation: fixed,
            attackCount: pos.attacks,
            readyCount: pos.remaining.length,
            opponents: pos.opponents,
            triggers: pos.pool ? pos.pool.counts.flatMap((_, bonus)=>{
                const weight = drawTriggers(pos.pool).reduce((v, d)=>v + (bonus === d.bonus ? d.weight : 0), 0);
                return weight ? [
                    {
                        bonus,
                        weight
                    }
                ] : [];
            }) : []
        };
    }
    seed();
    return render();
}
