import { draw, topCards, bottomCards, withTop, withBottom } from './engine.js';
import { matchesFilter } from './actions.js';
export function revealTitle(a) {
    const owner = a.side === 'self' ? '我方' : '对手';
    const count = a.count === 'all' ? '全部' : typeof a.count === 'number' ? a.count + ' 张' : 'X 张';
    if (a.zone !== 'hand') return '公开' + owner + (a.zone === 'deckTop' ? '牌顶' : '牌底') + ' ' + count;
    return (a.mode === 'random' ? '随机公开' : a.count === 'all' ? '公开' : (a.chooser ?? a.side) === 'self' ? '我方选择公开' : '对手选择公开') + owner + '手牌 ' + count;
}
export function decisionSide(a) {
    if (a?.zone === 'hand' && a.count !== 'all' && a.mode !== 'random') return a.chooser ?? a.side;
}
export function handOutcomes(a, hands) {
    const owner = a.side === 'self' ? '己方' : '对手';
    const hand = hands?.[a.side];
    if (!hand || !hand.cards.length && !hand.complete) throw Error('请在' + owner + '战局登记可公开的手牌。');
    if ((a.mode === 'random' || a.count === 'all') && !hand.complete) throw Error('随机公开或公开全部手牌须在' + owner + '战局勾选已登记完整手牌。');
    const candidates = hand.cards.filter((c)=>!a.filter || matchesFilter(a.filter, c));
    const n = a.count === 'all' ? candidates.length : a.count;
    if (n > candidates.length) throw Error(owner + '手牌中符合公开条件的牌只有 ' + candidates.length + ' 张，需要 ' + n + ' 张。请核对登记或关闭该效果。');
    const groups = new Map();
    for (const card of candidates){
        const key = card.code.startsWith('手填') ? JSON.stringify([
            card.type,
            card.level,
            card.soul,
            card.name,
            card.traits
        ]) : card.code;
        const g = groups.get(key) ?? {
            card,
            n: 0
        };
        g.n++;
        groups.set(key, g);
    }
    let list = [
        {
            cards: [],
            ways: 1
        }
    ];
    let remaining = candidates.length;
    for (const g of groups.values()){
        remaining -= g.n;
        const next = [];
        for (const b of list){
            const need = n - b.cards.length;
            let ways = 1;
            for(let i = 0; i <= Math.min(g.n, need); i++){
                if (i) ways = ways * (g.n - i + 1) / i;
                if (need - i > remaining) continue;
                next.push({
                    cards: b.cards.concat(Array(i).fill(g.card)),
                    ways: b.ways * ways
                });
                if (next.length > 512) throw Error('手牌公开组合过多，请减少候选牌或公开张数。');
            }
        }
        list = next;
    }
    const mass = list.reduce((s, b)=>s + b.ways, 0);
    return list.map(({ cards, ways }, i)=>({
            value: String(i),
            label: cards.length ? '公开 ' + cards.map((c)=>c.name + '（' + c.code + ' · L' + c.level + '）').join('、') : '手牌为空，公开 0 张',
            cards: cards.map((card)=>({
                    card,
                    cx: card.type === '高潮卡',
                    level: card.level
                })),
            weight: a.mode === 'random' ? ways / mass : 1
        }));
}
export function observeOpponent(state, n, bottom, shuffle) {
    const total = Math.min(n, state.deck);
    if (!total) throw Error('对手牌库已空，无法公开牌库。');
    let branches = [
        {
            order: '',
            state,
            weight: 1
        }
    ];
    for(let i = 0; i < total; i++){
        const next = new Map();
        for (const b of branches)for (const d of draw(b.state, bottom)){
            const order = shuffle ? [
                ...b.order,
                String(d.cx)
            ].sort().join('') : b.order + d.cx;
            const prev = next.get(order), weight = b.weight * d.probability;
            if (prev) prev.weight += weight;
            else next.set(order, {
                order,
                state: d.state,
                weight
            });
        }
        branches = [
            ...next.values()
        ];
    }
    return branches.map((b)=>{
        const cards = [
            ...b.order
        ].map((c)=>({
                cx: c === '1'
            }));
        const top = bottom ? topCards(b.state) : b.order + topCards(b.state);
        const base = bottom ? b.order + bottomCards(b.state) : bottomCards(b.state);
        return {
            value: b.order,
            label: cards.map((c)=>c.cx ? 'CX' : '非潮').join(shuffle ? '、' : ' → '),
            cards,
            weight: b.weight,
            state: shuffle ? state : withBottom(withTop(state, top), base)
        };
    });
}
