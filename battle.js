import { sameName, cardId, printedKey } from './identity.js';
export const zoneNames = [
    '手牌',
    '控室',
    '库存',
    '时计',
    '等级区',
    '思出区',
    '前列',
    '其他舞台',
    '高潮区',
    '舞台'
];
export function memoryCount(own, link, distinct = true) {
    if (!own?.completeZones?.includes('思出区')) throw Error('请在己方战局登记思出区卡号并勾选思出区已完整登记。空区也需要勾选。');
    const cards = own.zones?.filter((c)=>c.zone === '思出区') ?? [];
    const names = new Set();
    let total = 0;
    for (const c of cards){
        if (link !== undefined) {
            if (!c.links) throw Error('无法核对思出区的 LINK，请填写完整卡号：' + c.name);
            if (!c.links.some((label)=>printedKey(label) === printedKey(link))) continue;
        }
        names.add(printedKey(cardId(c.name)));
        total += c.n;
    }
    return distinct ? names.size : total;
}
export function greatPerformanceSource(effect) {
    let gained = false;
    for (const raw of effect.split(/\r?\n/)){
        const line = raw.normalize('NFKC').trim();
        if (/^[【〖]永[】〗]\s*大活[跃躍](?:\s|[（(。.]|$)/.test(line)) return 'printed';
        if (/此卡获得(?:以下(?:\d+个)?能力[。.])?\s*(?:『[^『』]*』\s*)*『\s*[【〖]永[】〗]\s*大活[跃躍](?:\s|[（(』]|$)/.test(line)) gained = true;
    }
    return gained ? 'gained' : undefined;
}
export function greatPerformanceActive(opponents) {
    const center = opponents?.[1];
    return !!center?.greatPerformance && !center.reversed;
}
export function battleDamageShield(effect) {
    for (const raw of effect.split(/\r?\n/)){
        const line = raw.normalize('NFKC').trim();
        if (!/^[【〖]永[】〗]/.test(line)) continue;
        const protection = /(?:在)?此卡的?战斗中\s*[,，]?\s*你不会受到对手角色(?:卡)?的?\s*[【〖]自[】〗]的?效果(?:造成|产生|给予|导致)的伤害/.exec(line);
        if (!protection) continue;
        const prefix = line.slice(0, protection.index).replace(/^[【〖]永[】〗]\s*/, '');
        const condition = prefix.match(/^(.+?(?:的话|时|期间))[,，]/)?.[1] ?? '';
        const bonus = prefix.match(/此卡的?战斗力\s*\+\s*(\d+)/);
        return {
            condition,
            powerBonus: bonus ? Number(bonus[1]) : 0
        };
    }
}
export function extractRequirements(text) {
    const result = [];
    if (/(?:你(?:的)?|己方)?前列(?:没有|无|不存在)其他角色|前列只有(?:此卡|这张卡)/.test(text)) result.push({
        kind: '前列无其他角色'
    });
    const partner = text.match(/你有其他\s*「([^」]+)」(?=[，,。；;]|的话|且|$)/);
    if (partner && !/前列有其他|后列有其他/.test(text)) result.push({
        kind: '区域卡名',
        zone: '舞台',
        names: [
            partner[1]
        ],
        count: 1
    });
    const cx = text.match(/(?:联动|高潮区有)\s*[「『]([^」』]+)[」』]/);
    if (cx) result.push({
        kind: 'CX联动',
        name: cx[1]
    });
    else {
        const named = text.match(/[「『]([^」』]+)[」』]\s*(?:CX)?联动/);
        if (named) result.push({
            kind: 'CX联动',
            name: named[1]
        });
    }
    const hand = text.match(/手牌(?:数|张数)?(?:在|为|≤|不超过)?\s*(\d+)\s*(?:张?以下|张?以内|张)?/);
    if (hand && /以下|以内|≤|不超过/.test(hand[0])) result.push({
        kind: '手牌上限',
        max: Number(hand[1])
    });
    const trait = text.match(/其他\s*《([^》]+)》\s*的?角色\s*(?:有|至少|不少于|≥)\s*([1-4])\s*(?:个|张|名)?(?:以上)?(?!\d|以下|以内)/);
    if (trait && !/前列|后列|以下|以内|或《/.test(text)) result.push({
        kind: '其他角色特征',
        trait: trait[1],
        count: Number(trait[2])
    });
    const front = text.match(/前列有其他\s*[「『]([^」』]+)[」』]/);
    if (front) result.push({
        kind: '其他前列角色',
        name: front[1]
    });
    const marker = text.match(/(?:置于|放在|放到|放置在)\s*[「『]([^」』]+)[」』]\s*(?:的)?下(?:方)?作为指示物/);
    if (marker) result.push({
        kind: '区域卡名',
        zone: '舞台',
        names: [
            marker[1]
        ],
        count: 1
    });
    return result;
}
export function validatedRequirements(value) {
    if (!Array.isArray(value) || value.length > 10) throw Error('请核对结构化发动条件。');
    function name(v) {
        if (typeof v !== 'string' || !v.trim() || v.length > 160) throw Error('请核对条件卡名。');
        return v.trim();
    }
    return value.map((r)=>{
        if (r?.kind === '前列无其他角色') return {
            kind: r.kind
        };
        if (r?.kind === 'CX联动' || r?.kind === '其他前列角色') return {
            kind: r.kind,
            name: name(r.name)
        };
        if (r?.kind === '其他角色特征' && Number.isInteger(r.count) && r.count >= 1 && r.count <= 4) return {
            kind: r.kind,
            trait: name(r.trait).replace(/^《(.+)》$/, '$1'),
            count: r.count
        };
        if (r?.kind === '手牌上限' && Number.isInteger(r.max) && r.max >= 0 && r.max <= 50) return {
            kind: r.kind,
            max: r.max
        };
        if (r?.kind === '区域卡名' && zoneNames.includes(r.zone) && Array.isArray(r.names) && r.names.length >= 1 && r.names.length <= 10 && Number.isInteger(r.count) && r.count >= 1 && r.count <= 50) return {
            kind: r.kind,
            zone: r.zone,
            names: r.names.map(name),
            count: r.count,
            ...r.distinct === true ? {
                distinct: true
            } : {}
        };
        throw Error('未知或无效的结构化发动条件。');
    });
}
export function requirementsMet(requirements, own, otherFront, completeFront) {
    if (!requirements?.length) return true;
    return requirements.every((r)=>{
        if (r.kind === '前列无其他角色') return otherFront.length === 0;
        if (r.kind === '其他前列角色') {
            return otherFront.some((n)=>sameName(n, r.name, '角色卡')) || !completeFront;
        }
        if (r.kind === '其他角色特征') {
            const back = own?.zones?.filter((c)=>c.zone === '其他舞台' || c.zone === '舞台') ?? [];
            const others = [
                ...otherFront,
                ...back.flatMap((c)=>Array(c.n).fill(c.name))
            ];
            let matched = 0;
            const missing = [];
            for (const code of others){
                const traits = own?.stageTraits?.get(code);
                if (!traits) missing.push(code);
                else if (traits.some((t)=>printedKey(t) === printedKey(r.trait))) matched++;
            }
            if (matched >= r.count) return true;
            const full = own?.completeZones?.includes('舞台');
            const openFront = completeFront || full ? 0 : Math.max(0, 2 - otherFront.length);
            const openBack = full || own?.completeZones?.includes('其他舞台') ? 0 : Math.max(0, 2 - (others.length - otherFront.length));
            if (matched + missing.length + openFront + openBack < r.count) return false;
            if ((full || completeFront && own?.completeZones?.includes('其他舞台')) && missing.length) throw Error('无法核对舞台角色特征，请填写完整卡号或补录特征：' + missing.join('、'));
            return true;
        }
        if (!own) return true;
        if (r.kind === 'CX联动') return own.cx === undefined || sameName(own.cx, r.name, '高潮卡');
        if (r.kind === '手牌上限') return own.hand === undefined || own.hand <= r.max;
        const stage = r.zone === '舞台';
        const match = (card)=>r.names.some((name)=>sameName(name, card));
        const known = own.zones?.filter((c)=>(stage ? [
                '其他舞台',
                '舞台'
            ].includes(c.zone) : c.zone === r.zone) && match(c.name)) ?? [];
        const front = stage ? otherFront.filter(match) : [];
        const n = r.distinct ? new Set([
            ...known.map((c)=>c.name),
            ...front
        ].map((s)=>printedKey(cardId(s)))).size : known.reduce((sum, c)=>sum + c.n, front.length);
        return n >= r.count || !own.completeZones?.includes(r.zone);
    });
}
export function calculateAttackSoul(soul, bonus, mode, opponent, noIncrease = false, printedSoul = soul) {
    const initial = noIncrease ? Math.min(soul, printedSoul) : soul;
    const shift = mode === '侧面' ? -(opponent?.level ?? 0) : mode === '直接' && !noIncrease ? 1 : 0;
    return Math.max(0, initial + shift + (noIncrease ? 0 : bonus));
}
export function reversalRate(ownPower, opponent, mode, unknownRate = 1) {
    if (mode !== '正面' || !opponent || opponent.reversed) return 0;
    if (ownPower == null || opponent.power == null) return unknownRate;
    return ownPower >= opponent.power ? 1 : 0;
}
