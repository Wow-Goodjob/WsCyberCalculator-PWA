import { solve } from './engine.js';
import { entryZones, activationIndices, activeCardEvents, runEvents, checkActions, isStandbyStand } from './events.js';
import { SearchSession, program, stagedSolve } from './stages.js';
import { requirementsMet } from './battle.js';
import { decisionSide, handOutcomes } from './public-cards.js';
import { programNeeds } from './actions.js';
const isSetup = (a)=>[
        '登场',
        '高潮放置时',
        '攻击阶段开始'
    ].includes(a.timing);
const describe = (a)=>(a.kind === '伤害（不判定）' ? '烧' : a.kind) + ([
        '洗费',
        '摇匀',
        '毛球',
        '射血',
        '射血烧'
    ].includes(a.kind) ? '' : ' ' + a.x) + (a.repeat > 1 ? ' × ' + a.repeat : '');
const join = (...parts)=>parts.filter(Boolean).join('，');
function decisions(rows, mode, setup) {
    const { enabled = [], auto = [] } = mode;
    if (!Array.isArray(auto) || auto.some((i)=>!Number.isInteger(i) || !rows[i])) throw Error('自动效果编号无效。');
    const group = (i)=>rows[i].choice ? rows.flatMap((r, j)=>r.choice === rows[i].choice ? [
                j
            ] : []) : activationIndices(rows, i);
    const required = auto.filter((i)=>rows[i].choice && !rows[i].optional && !rows[i].condition);
    if (!Array.isArray(enabled)) throw Error('效果选择无效。');
    activeCardEvents(rows, [
        ...enabled,
        ...required
    ]);
    const checked = [
        ...new Set(enabled.flatMap((i)=>activationIndices(rows, i)))
    ];
    function allowed(r) {
        if (!setup) return true;
        if (r.timing === '高潮放置时' && mode.ownBattle?.cx === '') return false;
        return requirementsMet(r.requirements, mode.ownBattle, mode.otherFront ?? [], !!mode.frontComplete);
    }
    let choices = [
        {
            enabled: checked.filter((i)=>isSetup(rows[i]) === setup && allowed(rows[i])),
            label: ''
        }
    ];
    for (const i of new Set(auto)){
        const a = rows[i], ids = group(i);
        if (isSetup(a) !== setup) continue;
        if (!allowed(a)) continue;
        if (ids[0] !== i || ids.some((j)=>enabled.includes(j)) || !a.optional && !a.choice) throw Error('同一效果不能同时自动推荐和强制发动。');
        const selections = a.activation ? [
            i
        ] : ids;
        const options = a.optional ? [
            null,
            ...selections
        ] : selections;
        if (choices.length * options.length > 64) throw Error('单卡效果组合过多，请固定部分效果。');
        choices = choices.flatMap((prev)=>options.map((j)=>({
                    enabled: j === null ? prev.enabled : [
                        ...prev.enabled,
                        ...activationIndices(rows, j)
                    ],
                    label: join(prev.label, j === null ? '不发动' + ids.map((k)=>describe(rows[k])).join('/') : '发动' + describe(rows[j]))
                })));
    }
    return choices.sort((a, b)=>a.enabled.length - b.enabled.length).map((c)=>({
            ...c,
            events: rows.filter((r, i)=>isSetup(r) === setup && allowed(r) && (!r.choice && !r.optional && !r.condition || c.enabled.includes(i)))
        }));
}
export function buildActor(name, soul, rows, mode) {
    for (const [key, v] of Object.entries(mode.odds ?? {})){
        if (!rows[Number(key)]?.gate || !Number.isFinite(v) || v < 0 || v > 100) throw Error('请填写 0 到 100 之间的执行概率。');
    }
    if (mode.fromWaiting && mode.entrySource && mode.entrySource !== '控室') throw Error('请核对控室登场标记与实际来源。');
    const source = mode.entrySource ?? (mode.waiting || mode.fromWaiting ? '控室' : undefined);
    if (source !== undefined && !entryZones.includes(source)) throw Error('未知登场来源。');
    if (mode.pendingEntry && !source) throw Error('请指定联动登场来源。');
    if (mode.waiting && mode.pendingEntry) throw Error('待机候选与联动登场不能同时选择。');
    rows = rows.map((row)=>{
        const available = !(mode.pendingEntry && row.timing === '登场') && (!row.entry || mode.pendingEntry && source === row.entry.from) && (!row.sources || source && row.sources.includes(source));
        return available ? row : {
            ...row,
            timing: ''
        };
    });
    const standbyIndex = rows.findIndex(isStandbyStand);
    if (mode.waiting && standbyIndex < 0) throw Error('这张角色卡没有配置待机竖置。');
    if (mode.waiting && rows.some(isSetup)) throw Error('待机候选的其他登场或攻击阶段开始效果暂未支持。');
    const standby = standbyIndex < 0 ? undefined : {
        name,
        row: rows[standbyIndex],
        effectIndex: standbyIndex,
        waiting: !!mode.waiting,
        fromWaiting: !!mode.fromWaiting,
        enabled: !!(mode.enabled?.includes(standbyIndex) || mode.auto?.includes(standbyIndex)),
        forced: !!mode.enabled?.includes(standbyIndex),
        printedSoul: mode.printedSoul ?? soul
    };
    let setup = decisions(rows, mode, true).map((d)=>({
            ...d,
            events: d.events.map((a)=>mode.markerNames ? {
                    ...a,
                    markerNames: mode.markerNames
                } : a),
            marker: mode.marker != null && d.enabled.includes(mode.marker)
        }));
    if (mode.pendingEntry) {
        const own = mode.ownBattle;
        const active = setup.filter((s)=>s.events.some((a)=>a.entry));
        if (!active.length) throw Error(name + ' · 请核对高潮联动、登场来源与发动选择。已结算请选择本回合已登场。');
        setup = active.filter((s)=>s.events.filter((a)=>a.entry).length === 1 && s.events.every((a)=>!a.entry || (own?.level ?? 3) >= (a.entry.minLevel ?? 0) && (own?.stock ?? 50) >= (a.entry.stock ?? 0) && (own?.hand ?? 50) >= (a.entry.hand ?? 0)));
        if (!setup.length) throw Error(name + ' · 联动登场的等级、库存或手牌不足，请核对高潮放置时的状态。');
        for (const s of setup)s.label = '从' + source + '登场 · ' + s.events.find((a)=>a.entry).condition;
    }
    const variants = decisions(rows, mode, false).map((d)=>({
            enabled: d.enabled,
            label: d.label,
            damage: [
                soul
            ],
            attackIndex: 0,
            effects: d.events
        }));
    return {
        arrivalActions: mode.arrivalActions,
        rideActions: mode.rideActions,
        setup,
        program: program(soul, rows, mode),
        standby,
        card: {
            name,
            ...variants[0],
            ...variants.length > 1 ? {
                variants
            } : {}
        }
    };
}
export function recommend(initial, actors, manual, history, pool, levels, locked, battle, session = new SearchSession()) {
    checkActions(manual);
    const options = manual.map((a)=>{
        if (a.options === undefined) return [
            a
        ];
        if (!Array.isArray(a.options) || !a.options.length || a.options.length > 4) throw Error('前置效果选项无效。');
        checkActions(a.options.filter((x)=>x !== null));
        return a.options;
    });
    const sizes = [
        ...actors.map((a)=>a.setup.length),
        ...options.map((o)=>o.length)
    ];
    const total = sizes.reduce((v, n)=>v * n, 1);
    if (total > 128) throw Error('前置效果组合超过 128 种，请先固定部分效果。');
    if (history.length && total > 1 && locked == null) throw Error('缺少已结算的前置效果记录。');
    const laneStride = total * 512;
    const lockedLane = locked == null ? undefined : Math.floor(locked / laneStride);
    if (locked != null) locked %= laneStride;
    if (lockedLane !== undefined && (!Number.isInteger(locked) || lockedLane < 0 || lockedLane >= 6)) throw Error('前置效果记录无效。');
    function evaluate(id, fixed) {
        let key = id;
        const take = (size)=>{
            const n = key % size;
            key = Math.floor(key / size);
            return n;
        };
        const setup = actors.map((a)=>a.setup[take(a.setup.length)]);
        const indices = options.map((o)=>take(o.length));
        const chosen = options.map((o, i)=>o[indices[i]]);
        const labels = setup.flatMap((s, i)=>s.label ? [
                '#' + (i + 1) + ' ' + s.label
            ] : []);
        chosen.forEach((a, i)=>{
            if (options[i].length > 1) labels.push((manual[i].source || '事件 ' + (i + 1)) + ' ' + (a ? '发动' + describe(a) : '不发动' + options[i].filter(Boolean).map((v)=>describe(v)).join('/')));
        });
        const slots = actors.flatMap((_, i)=>setup[i].marker ? [] : [
                i
            ]);
        const cards = slots.map((i)=>actors[i].card);
        const positions = slots.map((i)=>battle?.actors[i]);
        const lanes = positions.map((a)=>a?.lane);
        const plans = [];
        function place(i) {
            if (i === slots.length) {
                plans.push(lanes.slice());
                return;
            }
            if (!battle?.opponents || positions[i]?.lane !== undefined || actors[slots[i]].standby?.waiting) {
                place(i + 1);
                return;
            }
            for(let lane = 0; lane < 3; lane++){
                if (lanes.includes(lane) || battle.own?.otherFront?.[lane]) continue;
                lanes[i] = lane;
                place(i + 1);
                lanes[i] = undefined;
            }
        }
        place(0);
        if (!plans.length) throw Error('己方前列位置不足，请核对对位和其他前列角色。');
        if (lockedLane !== undefined && !plans[lockedLane]) throw Error('起始对位已变化，请重新计算。');
        let formation = lockedLane ?? 0;
        const steps = history.map((h)=>({
                ...h,
                index: slots.indexOf(h.index)
            }));
        const setupRows = setup.flatMap((s)=>s.events);
        const liveSetup = setupRows.some((a)=>a.timing === '高潮放置时');
        if (liveSetup && steps.some((h)=>!('kind' in h))) throw Error('高潮放置时请先分步记录实际结算结果。');
        const opening = liveSetup ? [
            '高潮放置时',
            '攻击阶段开始'
        ].flatMap((timing)=>slots.flatMap((i, owner)=>program(0, setup[i].events.filter((a)=>a.timing === timing), {}, true).map((op)=>({
                        ...op,
                        setupOwner: owner
                    })))) : [];
        const split = manual.findLastIndex((a)=>a.mainPhase) + 1;
        const actions = [
            ...slots.flatMap((i)=>actors[i].arrivalActions ?? []),
            ...setupRows.filter((a)=>a.timing === '登场'),
            ...chosen.slice(0, split),
            ...slots.flatMap((i)=>actors[i].rideActions ?? []),
            ...liveSetup ? [] : setupRows.filter((a)=>a.timing === '攻击阶段开始'),
            ...chosen.slice(split)
        ].filter((a)=>a !== null);
        const needsLevels = cards.some((c)=>(c.variants ?? [
                c
            ]).some((p)=>p.effects?.some((a)=>a.kind === '射血烧' || a.actions && programNeeds(a.actions).opponentLevels)));
        const decisions = new Map();
        function collect(list) {
            for (const a of list){
                if (a.op === 'reveal' && a.zone === 'hand' && decisionSide(a)) {
                    const outcomes = handOutcomes(a, initial.hands);
                    if (outcomes.length > 1) decisions.set(a, outcomes);
                }
                if (a.op === 'if') {
                    collect(a.then);
                    collect(a.else ?? []);
                }
                if (a.op === 'repeat') collect(a.actions);
            }
        }
        for (const row of actions)if (row.repeat && row.actions) collect(row.actions);
        const choices = [
            ...decisions
        ];
        const variants = choices.reduce((n, [, opts])=>n * opts.length, 1);
        if (total * variants > 512) throw Error('前置公开选项过多，请只登记拟公开的手牌。');
        if (key >= variants) throw Error('前置手牌选项已变化，请重新计算。');
        const picks = new Map();
        function run(pickId, fixed) {
            const notes = labels.slice();
            let index = pickId;
            for (const [a, opts] of choices){
                const pick = index % opts.length;
                index = Math.floor(index / opts.length);
                picks.set(a, pick);
                notes.push(opts[pick].label);
            }
            const sequence = runEvents(initial, actions, initial.stock, initial.stockCx, levels, pool, needsLevels, picks, battle?.own);
            const lethal = sequence.steps.at(-1)?.lethal ?? 0;
            const live = sequence.belief.filter((b)=>b.state.clock < 28);
            const mass = live.reduce((v, b)=>v + b.probability, 0);
            const nextPool = live[0]?.state.own;
            if (cards.length && live.some((b)=>JSON.stringify(b.state.own) !== JSON.stringify(nextPool))) throw Error('前置事件产生了多种我方触发状态，请改用仅计算事件，或指定已知触发。');
            const prior = live.map(({ state, probability })=>({
                    state,
                    probability: probability / mass
                }));
            const result = cards.length && mass ? steps.some((h)=>!('kind' in h)) ? solve(initial, cards, steps, nextPool, prior, fixed) : stagedSolve(prior, slots.map((i)=>actors[i].program), steps, nextPool, fixed, slots.map((i)=>actors[i].standby), battle ? {
                ...battle,
                actors: slots.map((i, j)=>({
                        ...battle.actors[i],
                        lane: plans[formation][j]
                    }))
            } : undefined, opening, session) : {
                sequenceOnly: true,
                lethal: !mass,
                ranking: [],
                belief: sequence.belief,
                fixedContinuation: false
            };
            const stage = 'stage' in result && result.stage ? {
                ...result.stage,
                index: slots[result.stage.index]
            } : undefined;
            const ranking = result.ranking.map((r)=>({
                    ...r,
                    index: slots[r.index],
                    upper: 'upper' in r ? Number(r.upper) : r.probability
                }));
            const ceiling = stage?.upper ?? Math.max(0, ...ranking.map((r)=>r.upper));
            const overall = Math.min(1, lethal + mass * (stage?.probability ?? ranking[0]?.probability ?? 0));
            const upper = Math.max(overall, Math.min(1, lethal + mass * ceiling));
            const used = setup.reduce((n, s)=>n + s.enabled.length, 0) + chosen.filter(Boolean).length;
            return {
                ...result,
                stage,
                ranking,
                overall,
                upper,
                used,
                setupId: id % total + pickId * total + formation * laneStride,
                setupLabel: notes.join(' · '),
                slots,
                setupEnabled: setup.map((s)=>s.enabled),
                eventChoices: indices,
                ...actions.length ? {
                    steps: sequence.steps,
                    eventLethal: lethal
                } : {}
            };
        }
        if (locked != null) return run(key, fixed);
        function decide(i, offset, stride) {
            if (i === choices.length) return run(offset, fixed);
            const [a, opts] = choices[i], adversary = decisionSide(a) === 'opponent';
            let best;
            let ceiling = adversary ? 1 : 0;
            for(let j = 0; j < opts.length; j++){
                const result = decide(i + 1, offset + j * stride, stride * opts.length);
                ceiling = adversary ? Math.min(ceiling, result.upper) : Math.max(ceiling, result.upper);
                if (!best || (adversary ? result.overall < best.overall : result.overall > best.overall)) best = result;
            }
            return {
                ...best,
                upper: ceiling
            };
        }
        let best;
        let ceiling = 0;
        for(formation = 0; formation < plans.length; formation++){
            const candidate = decide(0, 0, 1);
            ceiling = Math.max(ceiling, candidate.upper);
            if (!best || candidate.overall > best.overall + 1e-12) best = candidate;
        }
        return {
            ...best,
            upper: ceiling
        };
    }
    function compare(fixed) {
        let best;
        const comparisons = [];
        for(let i = locked ?? 0; i <= (locked ?? total - 1); i++){
            const r = evaluate(i, fixed);
            if (!fixed && r.fixedContinuation && total > 1 && locked == null) return;
            if (!best || r.overall > best.overall + 1e-12 || Math.abs(r.overall - best.overall) <= 1e-12 && r.used < best.used) best = r;
            comparisons.push({
                id: r.setupId,
                label: r.setupLabel,
                probability: r.overall,
                upper: r.upper,
                first: r.ranking[0]?.index
            });
        }
        const upper = Math.max(...comparisons.map((c)=>c.upper));
        const lower = best.overall;
        const candidate = best.ranking[0];
        const certified = !!candidate && comparisons.every((c)=>c.id === best.setupId || c.upper <= lower) && best.ranking.slice(1).every((o)=>o.upper <= candidate.probability);
        return {
            ...best,
            overall: history.length ? undefined : lower,
            upper,
            certified,
            exact: comparisons.every((c)=>c.upper === c.probability) && best.complete !== false,
            comparisons: comparisons.length > 1 ? comparisons : []
        };
    }
    return compare(false) ?? compare(true);
}
