import { drawTriggers, triggerFaceKey } from './engine.js';
export function rideCommands(rides) {
    return rides.flatMap((r)=>r.choice === 'done' ? [] : r.options[r.choice].map((step)=>({
                ...step,
                ride: r
            })));
}
export function rideRegions(rides) {
    const events = [];
    for (const a of rideCommands(rides)){
        if (a.op === 'washStock') events.push({
            kind: '洗费',
            x: 1,
            repeat: 1,
            when: '始终'
        });
        if (a.op === 'damage') events.push({
            kind: '伤害（不判定）',
            x: a.points,
            repeat: a.times ?? 1,
            when: '始终'
        });
    }
    return events;
}
export const printedList = (s)=>s.normalize('NFKC').trim().toUpperCase().split(/[,、\s]+/).filter(Boolean);
export function rideDeck(rides, known, codes, enabled) {
    let top = codes.length ? codes.slice().map((id)=>id.trim().toUpperCase()) : known.map(String);
    let byCode = codes.length ? true : known.length ? false : undefined;
    const removed = [], bottom = [];
    for (const action of rideCommands(rides)){
        if (action.op !== 'lookOwnTop') continue;
        const { ride, limit } = action;
        const seen = printedList(ride.top);
        if (!seen.length && ride.destination === 'top') continue;
        if (!enabled) throw Error('请在我方卡组中启用随机触发或已知牌顶，再登记搭乘看顶结果。');
        if (seen.length > limit) throw Error(ride.name + ' 最多只能看 ' + limit + ' 张。');
        if (!seen.length && !top.length) throw Error('移到牌底或控室前请登记看到的牌。');
        if (seen.length) {
            const ordered = ride.options[ride.choice].some((s)=>s.op === 'orderOwnTop');
            const numbered = seen[0].includes('/');
            if (!seen.every((s)=>numbered ? s.includes('/') : /^[012]$/.test(s)) || byCode !== undefined && byCode !== numbered) throw Error('请统一使用完整卡号，或全部使用触发魂值 0、1、2。');
            byCode = numbered;
            const previous = top.slice(0, seen.length);
            const check = seen.slice();
            for (const old of previous){
                const index = ordered ? check.indexOf(old) : check[0] === old ? 0 : -1;
                if (index < 0) throw Error(ride.name + ' 的看顶与之前已知的牌顶不符。请按搭乘顺序填写；看顶1只能处理原来的第一张。');
                check.splice(index, 1);
            }
            top = [
                ...seen,
                ...top.slice(seen.length)
            ];
        }
        if (ride.destination === 'room') removed.push(top.shift());
        if (ride.destination === 'bottom') bottom.push(top.shift());
    }
    const sequence = [
        ...removed,
        ...top,
        ...bottom
    ];
    return {
        codes: byCode ? sequence : [],
        known: byCode ? [] : sequence.map(Number),
        removed: removed.length,
        bottom: bottom.length
    };
}
export function resolveRideDeck(pool, plan) {
    let state = pool;
    if (plan.known.length && pool.faces) throw Error('按卡面公开或触发时，请用完整卡号登记搭乘看到的牌。');
    for(let n = 0; n < plan.removed; n++){
        const branches = drawTriggers(state);
        if (branches.length !== 1) throw Error('请明确要送控室的牌顶卡号。');
        state = branches[0].pool;
    }
    if (!plan.bottom) return state;
    const faces = state.faces ?? state.counts.map((n, bonus)=>({
            bonus,
            n,
            mask: ''
        }));
    const len = state.known.length - plan.bottom;
    const keys = state.knownFaces ?? state.known.map((n)=>triggerFaceKey({
            bonus: n,
            mask: ''
        }));
    if (len < 0 || keys.length !== state.known.length) throw Error('请核对置底时的牌库明细。');
    return {
        ...state,
        faces,
        known: state.known.slice(0, len),
        knownFaces: keys.slice(0, len),
        bottomFaces: keys.slice(len)
    };
}
