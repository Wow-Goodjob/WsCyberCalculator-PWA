import { resolveCard } from './events.js';
export function triggerFaceKey(face) {
    return face.mask === undefined ? String(face.bonus) : face.bonus + ':' + face.mask + (face.level === undefined ? '' : ':L' + face.level) + (face.standby === undefined ? '' : ':S' + face.standby) + (face.cx === undefined ? '' : ':C' + Number(face.cx));
}
export const topCards = (s)=>s.knownTop ?? '0'.repeat(s.top ?? 0);
export function withTop(s, cards) {
    return {
        ...s,
        top: cards.match(/^0*/)[0].length,
        knownTop: cards.includes('1') ? cards : undefined
    };
}
export const bottomCards = (s)=>s.knownBottom ?? '0'.repeat(s.bottom ?? 0);
export function withBottom(s, cards) {
    return {
        ...s,
        bottom: cards.match(/^0*/)[0].length,
        knownBottom: cards.includes('1') ? cards : undefined
    };
}
export function draw(state, fromBottom = false) {
    if (!state.deck) throw new Error('牌库与控室都为空，无法继续结算。');
    const top = topCards(state), bottom = bottomCards(state);
    const unknown = state.deck - top.length - bottom.length;
    if (bottom.length && (fromBottom || !top.length && !unknown)) {
        const cx = Number(fromBottom ? bottom[0] : bottom.at(-1));
        return [
            {
                state: withBottom({
                    ...state,
                    deck: state.deck - 1,
                    cx: state.cx - cx
                }, fromBottom ? bottom.slice(1) : bottom.slice(0, -1)),
                cx,
                probability: 1
            }
        ];
    }
    if (top.length && (!fromBottom || !unknown)) {
        const cx = Number(fromBottom ? top.at(-1) : top[0]);
        return [
            {
                state: withTop({
                    ...state,
                    deck: state.deck - 1,
                    cx: state.cx - cx
                }, fromBottom ? top.slice(0, -1) : top.slice(1)),
                cx,
                probability: 1
            }
        ];
    }
    const unknownCx = state.cx - (top + bottom).replaceAll('0', '').length;
    return [
        0,
        1
    ].flatMap((cx)=>{
        const count = cx ? unknownCx : unknown - unknownCx;
        return count ? [
            {
                state: {
                    ...state,
                    deck: state.deck - 1,
                    cx: state.cx - cx
                },
                cx,
                probability: count / unknown
            }
        ] : [];
    });
}
export function addClock(state, cards) {
    const clock = state.clock + cards.length;
    if (clock >= 28) return {
        ...state,
        clock,
        clockCards: ''
    };
    let clockCards = state.clockCards + cards;
    let room = state.room;
    let roomCx = state.roomCx;
    while(clockCards.length >= 7){
        const batch = clockCards.slice(0, 7);
        const cx = batch.replaceAll('0', '').length;
        room += 6;
        roomCx += Math.min(cx, 6);
        clockCards = clockCards.slice(7);
    }
    return {
        ...state,
        clock,
        clockCards,
        room,
        roomCx
    };
}
export function segment(initial, damage) {
    const result = [];
    function refresh(state, probability, next) {
        if (state.deck || !state.room || state.clock >= 28) {
            next(state, probability);
            return;
        }
        const shuffled = {
            ...state,
            deck: state.room,
            cx: state.roomCx,
            room: 0,
            roomCx: 0,
            top: 0,
            bottom: 0,
            knownTop: undefined,
            knownBottom: undefined
        };
        for (const point of draw(shuffled)){
            refresh(addClock(point.state, String(point.cx)), probability * point.probability, next);
        }
    }
    function resolve(state, count, probability) {
        if (!state.deck) {
            result.push({
                state: {
                    ...state,
                    clock: 28
                },
                probability,
                observation: '牌库耗尽'
            });
            return;
        }
        for (const next of draw(state)){
            const revealed = count + 1;
            refresh(next.state, probability * next.probability, (current, weight)=>{
                if (current.clock >= 28 || !next.cx && !current.deck) {
                    result.push({
                        state: {
                            ...current,
                            clock: 28
                        },
                        probability: weight,
                        observation: current.clock >= 28 ? '刷新斩杀' : '牌库耗尽'
                    });
                } else if (next.cx) {
                    const canceled = {
                        ...current,
                        room: current.room + revealed,
                        roomCx: current.roomCx + 1
                    };
                    refresh(canceled, weight, (end, p)=>{
                        result.push({
                            state: end,
                            probability: p,
                            observation: '取消',
                            revealed
                        });
                    });
                } else if (revealed === damage) {
                    result.push({
                        state: addClock(current, '0'.repeat(damage)),
                        probability: weight,
                        observation: '命中'
                    });
                } else {
                    resolve(current, revealed, weight);
                }
            });
        }
    }
    resolve(initial, 0, 1);
    return result;
}
function cardOutcomes(belief, card, counts = []) {
    let branches = belief.map((entry)=>({
            ...entry,
            observation: ''
        }));
    for (const [i, damage] of card.damage.entries()){
        const merged = new Map();
        for (const branch of branches){
            const next = branch.state.clock >= 28 ? [
                {
                    state: branch.state,
                    probability: 1,
                    observation: '已斩杀'
                }
            ] : segment(branch.state, damage);
            for (const outcome of next){
                if (counts[i] != null && outcome.revealed !== counts[i]) continue;
                const observation = branch.observation ? branch.observation + ' / ' + outcome.observation : outcome.observation;
                const key = JSON.stringify([
                    observation,
                    outcome.state
                ]);
                const probability = branch.probability * outcome.probability;
                const previous = merged.get(key);
                if (previous) previous.probability += probability;
                else merged.set(key, {
                    state: outcome.state,
                    probability,
                    observation
                });
            }
        }
        branches = [
            ...merged.values()
        ];
    }
    const grouped = new Map();
    for (const { observation, ...entry } of branches){
        const key = observation + (entry.state.clock >= 28 ? '（斩杀）' : '');
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(entry);
    }
    return [
        ...grouped.entries()
    ].map(([observation, group])=>{
        const probability = group.reduce((sum, item)=>sum + item.probability, 0);
        return {
            observation,
            probability,
            belief: group.map((item)=>({
                    state: item.state,
                    probability: item.probability / probability
                }))
        };
    });
}
function total(pool) {
    return pool.counts.reduce((a, b)=>a + b, 0);
}
export function drawTriggers(pool) {
    const top = pool.known[0];
    if (pool.faces) {
        const faces = pool.faces;
        const bottom = pool.bottomFaces ?? [];
        const allBottom = bottom.length === total(pool);
        const forced = pool.topFace ?? pool.knownFaces?.[0] ?? (allBottom ? bottom[0] : undefined);
        const available = faces.map((face)=>{
            const key = triggerFaceKey(face);
            if (forced) return key === forced ? 1 : 0;
            if (top !== undefined && face.bonus !== top) return 0;
            return face.n - bottom.filter((id)=>id === key).length;
        });
        const denominator = available.reduce((a, b)=>a + b, 0);
        return faces.flatMap(({ bonus, n, mask, level, standby, cx }, i)=>{
            if (!n || !available[i] || !denominator) return [];
            const counts = pool.counts.slice();
            counts[bonus]--;
            return [
                {
                    bonus,
                    mask,
                    level,
                    standby,
                    cx,
                    weight: available[i] / denominator,
                    pool: {
                        ...pool,
                        counts,
                        known: pool.known.slice(1),
                        knownFaces: pool.knownFaces?.slice(1),
                        topFace: undefined,
                        bottomFaces: allBottom ? bottom.slice(1) : pool.bottomFaces,
                        faces: faces.map((f, j)=>j === i ? {
                                ...f,
                                n: n - 1
                            } : f)
                    }
                }
            ];
        });
    }
    return pool.counts.flatMap((n, bonus)=>{
        if (!n || top !== undefined && bonus !== top) return [];
        const counts = pool.counts.slice();
        counts[bonus]--;
        return [
            {
                bonus,
                weight: top === undefined ? n / total(pool) : 1,
                pool: {
                    counts,
                    known: pool.known.slice(1)
                }
            }
        ];
    });
}
export function revealCxCounts(pool, count) {
    if (!pool.faces || pool.faces.some((f)=>f.cx === undefined)) throw Error('公开潮数烧需要己方牌库的高潮卡明细。');
    if (!total(pool)) throw Error('己方牌库已经为空，暂不模拟己方刷新。');
    function combinations(n, k) {
        if (k < 0 || k > n) return 0;
        let result = 1;
        for(let i = 1; i <= k; i++)result = result * (n - i + 1) / i;
        return result;
    }
    const memo = new Map();
    function visit(p, n) {
        if (!n) return [
            {
                cx: 0,
                weight: 1
            }
        ];
        const totalCards = total(p), totalCx = p.faces.reduce((sum, f)=>sum + (f.cx ? f.n : 0), 0);
        if (n >= totalCards) return [
            {
                cx: totalCx,
                weight: 1
            }
        ];
        if (p.topFace || p.known.length || p.knownFaces?.length) {
            const key = JSON.stringify([
                n,
                p.faces.map((f)=>f.n),
                p.known,
                p.knownFaces,
                p.topFace,
                p.bottomFaces
            ]);
            const cached = memo.get(key);
            if (cached) return cached;
            const weights = new Map();
            for (const d of drawTriggers(p))for (const r of visit(d.pool, n - 1)){
                const cx = r.cx + Number(d.cx);
                weights.set(cx, (weights.get(cx) ?? 0) + d.weight * r.weight);
            }
            if (!weights.size) throw Error('己方已知牌顶与剩余牌库不一致。');
            const result = [
                ...weights
            ].sort((a, b)=>a[0] - b[0]).map(([cx, weight])=>({
                    cx,
                    weight
                }));
            memo.set(key, result);
            return result;
        }
        const bottom = p.bottomFaces ?? [];
        const isCx = (key)=>!!p.faces.find((f)=>triggerFaceKey(f) === key)?.cx;
        const unknown = totalCards - bottom.length;
        const unknownCx = totalCx - bottom.filter(isCx).length;
        const drawn = Math.min(n, unknown);
        const fixedCx = bottom.slice(0, Math.max(0, n - unknown)).filter(isCx).length;
        const denominator = combinations(unknown, drawn);
        const result = [];
        for(let cx = Math.max(0, drawn - (unknown - unknownCx)); cx <= Math.min(drawn, unknownCx); cx++){
            result.push({
                cx: cx + fixedCx,
                weight: combinations(unknownCx, cx) * combinations(unknown - unknownCx, drawn - cx) / denominator
            });
        }
        return result;
    }
    return visit(pool, Math.min(count, total(pool)));
}
function attacks(belief, card, pool, counts = []) {
    if (card.effects?.length) return resolveCard(belief, card.effects, card.damage[0], pool, counts);
    if (!pool) {
        const damage = card.damage.filter((n)=>n > 0);
        return cardOutcomes(belief, {
            ...card,
            damage
        }, counts).map((o)=>({
                ...o,
                bonus: null,
                pool,
                damage
            }));
    }
    const i = card.attackIndex ?? 0;
    const before = card.damage.slice(0, i);
    const results = [];
    for (const pre of cardOutcomes(belief, {
        ...card,
        damage: before
    }, counts.slice(0, i))){
        if (pre.belief.every((b)=>b.state.clock >= 28)) {
            results.push({
                ...pre,
                bonus: null,
                pool,
                damage: before
            });
            continue;
        }
        for (const draw of drawTriggers(pool)){
            const soul = card.damage[i] + draw.bonus;
            const rest = [
                ...soul ? [
                    soul
                ] : [],
                ...card.damage.slice(i + 1)
            ];
            const damage = [
                ...before,
                ...rest
            ];
            if (counts.length > damage.length) continue;
            for (const post of cardOutcomes(pre.belief, {
                ...card,
                damage: rest
            }, counts.slice(i))){
                results.push({
                    ...post,
                    bonus: draw.bonus,
                    pool: draw.pool,
                    damage,
                    observation: [
                        pre.observation,
                        post.observation
                    ].filter(Boolean).join(' / '),
                    probability: pre.probability * draw.weight * post.probability
                });
            }
        }
    }
    return results;
}
export function solve(initial, cards, history, pool, prior, forceFixed = false) {
    if (pool) {
        const left = pool.counts.slice();
        if (left.length !== 3 || left.some((n)=>!Number.isInteger(n) || n < 0) || total(pool) > 50 || total(pool) < cards.length) throw Error('我方牌库必须足够完成所有攻击，且最多 50 张。');
        for (const n of pool.known)if (!Number.isInteger(n) || n < 0 || n > 2 || --left[n] < 0) throw Error('已知牌顶与我方触发张数不符。');
    }
    let belief = prior ?? [
        {
            state: initial,
            probability: 1
        }
    ];
    let remaining = cards.map((_, index)=>index);
    const plans = cards.map((c)=>c.variants ?? [
            c
        ]);
    for (const step of history){
        if (!remaining.includes(step.index) || belief.every((item)=>item.state.clock >= 28)) {
            throw new Error('这一步无法结算，请检查记录。');
        }
        const plan = plans[step.index][step.variant ?? 0];
        if (!plan || plans[step.index].length > 1 && step.variant == null) throw Error('请核对已结算的效果选项。');
        if (!plan.effects?.length && step.counts && step.counts.length > plan.damage.length) throw new Error('翻牌记录超出段数。');
        const outcome = attacks(belief, plan, pool, step.counts).find((item)=>item.observation === step.observation && item.bonus === (step.bonus ?? null) && (step.counts?.length ?? 0) <= item.damage.length);
        if (!outcome) throw new Error('该结果或取消翻牌数与当前战局不符。');
        pool = outcome.pool;
        belief = outcome.belief;
        remaining = remaining.filter((index)=>index !== step.index);
    }
    const types = new Map();
    const ids = cards.map((c)=>{
        const key = JSON.stringify([
            c.damage,
            c.attackIndex ?? 0,
            c.effects ?? [],
            c.variants,
            c.enabled
        ]);
        if (!types.has(key)) types.set(key, types.size);
        return types.get(key);
    });
    const memo = new Map();
    const orderedMemo = new Map();
    const budgetExceeded = new Error('动态推荐分支过多');
    let evaluations = 0;
    let orderedWork = 0;
    function ordered(current, available, deck) {
        if (!available.length) return 0;
        if (available.some((i)=>plans[i].length > 1)) return best(current, available, deck, true);
        const order = available.map((i)=>ids[i]);
        const rest = available.slice(1);
        let sum = 0;
        for (const { state, probability } of current){
            if (state.clock >= 28) {
                sum += probability;
                continue;
            }
            const key = JSON.stringify([
                order,
                deck,
                state
            ]);
            let value = orderedMemo.get(key);
            if (value === undefined) {
                if (++orderedWork > 120000) throw Error('固定顺序的分支也过多，请记录已知触发或分段计算。');
                value = 0;
                for (const o of attacks([
                    {
                        state,
                        probability: 1
                    }
                ], plans[available[0]][0], deck)){
                    value += o.probability * (o.belief[0].state.clock >= 28 ? 1 : ordered(o.belief, rest, o.pool));
                }
                value = Math.min(1, value);
                orderedMemo.set(key, value);
            }
            sum += probability * value;
        }
        return Math.min(1, sum);
    }
    function best(current, available, deck, fixed = false) {
        if (!available.length) return 0;
        const choices = available.map((i)=>ids[i]);
        if (choices.every((t)=>t === choices[0]) && plans[available[0]].length === 1) return ordered(current, available, deck);
        const key = JSON.stringify([
            fixed,
            choices,
            deck,
            current
        ]);
        const cached = memo.get(key);
        if (cached !== undefined) return cached;
        const checked = new Set();
        let highest = 0;
        for (const index of fixed ? available.slice(0, 1) : available){
            if (checked.has(ids[index])) continue;
            checked.add(ids[index]);
            const rest = available.filter((i)=>i !== index);
            for (const plan of plans[index]){
                if ((evaluations += current.length) > (fixed ? 200000 : 100000)) {
                    if (fixed) throw Error('自动效果组合过多，请固定部分效果后重试。');
                    throw budgetExceeded;
                }
                let value = 0;
                for (const o of attacks(current, plan, deck)){
                    value += o.probability * (o.belief[0].state.clock >= 28 ? 1 : best(o.belief, rest, o.pool, fixed));
                }
                highest = Math.min(1, Math.max(highest, value));
                if (highest >= 1) break;
            }
            if (highest >= 1) break;
        }
        memo.set(key, highest);
        return highest;
    }
    function rank(fixed) {
        const evaluate = (index)=>{
            const rest = remaining.filter((i)=>i !== index);
            const options = plans[index].map((plan, variant)=>{
                const outcomes = attacks(belief, plan, pool).map((o)=>{
                    const continuation = o.belief[0].state.clock >= 28 ? 1 : fixed ? ordered(o.belief, rest, o.pool) : best(o.belief, rest, o.pool);
                    return {
                        bonus: o.bonus,
                        damage: o.damage,
                        observation: o.observation,
                        probability: o.probability,
                        continuation
                    };
                });
                const probability = Math.min(1, outcomes.reduce((sum, o)=>sum + o.probability * o.continuation, 0));
                return {
                    variant,
                    label: plan.label,
                    enabled: plan.enabled,
                    outcomes,
                    probability
                };
            });
            const chosen = options.reduce((a, b)=>b.probability > a.probability + 1e-12 ? b : a);
            return {
                ...chosen,
                alternatives: options.length > 1 ? options.map(({ label, variant, probability })=>({
                        label,
                        variant,
                        probability
                    })) : undefined
            };
        };
        const results = new Map();
        return remaining.map((index)=>{
            if (fixed) return {
                index,
                ...evaluate(index)
            };
            const id = ids[index];
            if (!results.has(id)) results.set(id, evaluate(index));
            return {
                index,
                ...results.get(id)
            };
        }).sort((a, b)=>b.probability - a.probability || a.index - b.index);
    }
    const lethal = belief.every((item)=>item.state.clock >= 28);
    const summary = {
        lethal,
        belief,
        pool,
        triggers: pool ? drawTriggers(pool).map(({ bonus, weight })=>({
                bonus,
                weight
            })) : []
    };
    try {
        return {
            ...summary,
            ...forceFixed ? {
                fixedContinuation: true
            } : {},
            ranking: lethal ? [] : rank(forceFixed)
        };
    } catch (err) {
        if (err !== budgetExceeded) throw err;
        memo.clear();
        evaluations = 0;
        return {
            ...summary,
            fixedContinuation: true,
            ranking: rank(true)
        };
    }
}
