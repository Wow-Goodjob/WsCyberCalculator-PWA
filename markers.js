import { markerPeek } from './recognition.js';
import { printedKey } from './identity.js';
import { cardEvents } from './events.js';
import { recognizeMain } from './main-effects.js';
export function markerRules(effect) {
    const text = effect.normalize('NFKC').replace(/\s/g, '');
    const result = {};
    const ride = text.match(/【起】(?:搭乘|搭载)\[此卡[^〕\]]*作为你其他的?「([^」]+)」的(?:标记|指示物)\]/);
    if (ride) {
        result.ride = ride[1];
        result.rideChoice = /以下2个效果中选择1个.*顶1张卡.*对手将自己的费用全部.*相同张数.*至多2张.*返回手牌/.test(text);
    }
    const ability = recognizeMain(effect).find((a)=>a.timing === '搭乘');
    if (ability) result.onRide = ability.options;
    const continuous = text.match(/【永】你其他《([^》]+)》的角色有([1-4])个以上的话,此卡的战斗力\+(\d+),此卡获得以下2个能力。『【永】你的回合中,此卡的战斗力\+(\d+)。』『【自】([^』]+)』/);
    if (continuous) result.continuous = {
        trait: continuous[1],
        count: Number(continuous[2]),
        power: Number(continuous[3]),
        turnPower: Number(continuous[4]),
        extra: continuous[5]
    };
    const grant = text.match(/高潮阶段开始时,你可以选择自己1个(没有(?:指示物|标记)的)?「([^」]+)」,将此卡正面朝上放置到那个角色的下方作为(?:指示物|标记)。这样做的话,那个回合中,那个角色的战斗力\+(\d+),给予那个角色以下能力。『【自】\[([^\]]+)\]此卡的(攻击结束时|攻击时),你可以支付费用。如果这么做的话,给对手造成(?:(\d+)次)?(\d+)点伤害。』/);
    if (grant) result.grant = {
        target: grant[2],
        empty: !!grant[1],
        power: Number(grant[3]),
        cost: grant[4],
        timing: grant[5] === '攻击时' ? '攻击时' : '攻击后',
        times: Number(grant[6] ?? 1),
        points: Number(grant[7])
    };
    const resident = text.match(/【自】\[([^\]]+)\](?:指示物|标记)区有此卡的话,此(?:指示物|标记)的舞台的(《[^》]+》(?:或《[^》]+》)*)的角色攻击时,你可以支付费用。如果这么做的话,给对手造成(\d+)点伤害。/);
    if (resident) result.resident = {
        cost: resident[1],
        traits: [
            ...resident[2].matchAll(/《([^》]+)》/g)
        ].map((t)=>t[1]),
        points: Number(resident[3])
    };
    return result;
}
export function registerMarkers(host, entries, lookup, hostTraits = [], hostMain = [], answers = {}) {
    if (!Array.isArray(entries) || entries.length > 50) throw Error('每个角色最多登记 50 张指示物。');
    const names = [], events = [];
    const peeks = [];
    const rides = [], manual = [];
    let power = 0;
    const used = new Set();
    function emit(card, ability, slot, index, entry) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw Error('请核对主阶段动作的选择。');
        const options = ability.options;
        const choice = entry.rideChoice ?? (ability.optional ? 'done' : Object.keys(options)[0]);
        if (typeof choice !== 'string' || choice !== 'done' && !Object.hasOwn(options, choice)) throw Error('卡面没有这个搭乘选项。');
        if (entry.top !== undefined && (typeof entry.top !== 'string' || entry.top.length > 650)) throw Error('请核对搭乘所看的牌。');
        const destination = entry.destination ?? 'top';
        const peek = choice !== 'done' && options[choice].find((a)=>a.op === 'lookOwnTop');
        if (peek && !peek.destinations.includes(destination)) throw Error('卡面不允许这样放置牌顶。');
        if (entry.returnCodes !== undefined && (typeof entry.returnCodes !== 'string' || entry.returnCodes.length > 250)) throw Error('请核对回收的卡号。');
        const returnTo = entry.returnTo ?? 'hand';
        const back = choice !== 'done' && options[choice].find((a)=>a.op === 'recoverRole');
        if (back && !back.destinations.some((t)=>t === returnTo)) throw Error('回收目的地不符合卡面。');
        rides.push({
            index,
            timing: ability.timing,
            listener: ability.listener,
            slot,
            name: card.name,
            choice,
            options,
            top: entry.top ?? '',
            destination,
            returnCodes: entry.returnCodes ?? '',
            returnTo
        });
        for (const a of choice === 'done' ? [] : options[choice])if (a.op === 'power') power += a.amount;
    }
    hostMain.forEach((a, k)=>{
        if (a.timing === '登场') emit({
            name: host
        }, a, 'entry:' + k, -1, answers['entry:' + k] ?? {
            rideChoice: 'done'
        });
    });
    const placed = [];
    for (const [index, input] of entries.entries()){
        if (!input || ![
            'registerMarker',
            'ride',
            'attachMarker'
        ].includes(input.op)) throw Error('指示物登记或新放置动作无效。');
        const entry = [
            'ride',
            'attachMarker'
        ].includes(input?.op) ? {
            ...input,
            op: 'registerMarker',
            granted: true
        } : input;
        if (entry?.op !== 'registerMarker' || typeof entry.code !== 'string' || !entry.code.trim() || entry.code.length > 60 || entry.granted !== undefined && typeof entry.granted !== 'boolean') throw Error('请逐张填写指示物卡号。');
        const card = lookup(entry.code.normalize('NFKC').trim().toUpperCase());
        if (!card) throw Error('未找到指示物卡号：' + entry.code + '，请核对完整编号。');
        const rules = markerRules(card.effect);
        const source = card.main ?? recognizeMain(card.effect);
        const peek = input.op === 'attachMarker' ? markerPeek(card.effect) : undefined;
        if (peek) {
            if (printedKey(host) !== printedKey(peek.target)) throw Error(card.code + ' 的假摩卡必须放在「' + peek.target + '」下。');
            peeks.push({
                code: card.code,
                cx: peek.cx,
                event: cardEvents([
                    peek.event
                ])
            });
        }
        if (!peek && entry.granted && !rules.grant && !rules.resident && !rules.ride && !source.some((a)=>a.timing !== '登场') && !hostMain.some((a)=>a.listener === '宿主')) manual.push(card.name + ' · 已计入指示物，未匹配到其他可自动结算的放置能力。');
        const ride = source.find((a)=>a.timing === '搭乘');
        const isRide = input.op === 'ride' || entry.granted && input.op !== 'attachMarker' && rules.ride;
        if (input.faceUp !== undefined && typeof input.faceUp !== 'boolean') throw Error('请核对正反面。');
        if (ride && isRide) {
            rules.ride = ride.target;
            rules.onRide = ride.options;
        }
        if (input?.op === 'attachMarker' && input.rideChoice != null) throw Error('仅贴付时不能选择搭乘能力。');
        const match = (name)=>printedKey(host) === printedKey(name);
        if (input.op !== 'attachMarker' && rules.ride && !match(rules.ride)) throw Error(card.name + ' 的搭乘对象必须是 ' + rules.ride);
        const passive = rules.resident;
        if (passive && passive.traits.some((t)=>hostTraits.some((v)=>printedKey(v) === printedKey(t)))) {
            events.push(...cardEvents([
                {
                    timing: '攻击时',
                    optional: true,
                    when: '始终',
                    condition: card.code + ' · 指示物区 · ' + passive.cost,
                    actions: [
                        {
                            op: 'damage',
                            points: passive.points
                        }
                    ]
                }
            ]));
        }
        if (entry.rideChoice !== undefined && (!isRide || !rules.onRide)) throw Error('请核对本回合搭乘选项和卡号。');
        if (isRide && rules.ride) {
            if (ride) emit(card, ride, 'ride:' + names.length, names.length, input.op === 'ride' ? entry : {
                ...entry,
                rideChoice: entry.rideChoice ?? 'done'
            });
            else manual.push(card.name + ' · 已识别搭乘，附带操作尚需手动处理。');
        } else if (entry.granted && rules.grant && input.op !== 'attachMarker') {
            const g = rules.grant;
            if (!match(g.target)) throw Error('指示物 ' + card.code + ' 只能向 ' + g.target + ' 授予此能力。');
            if (g.empty && names.length) throw Error(card.name + ' 必须贴到没有指示物的角色，请按放置顺序登记。');
            power += g.power;
            events.push(...cardEvents([
                {
                    timing: g.timing,
                    optional: true,
                    when: '始终',
                    condition: card.code + ' · 本回合贴付 · ' + g.cost,
                    actions: [
                        {
                            op: 'damage',
                            points: g.points,
                            times: g.times
                        }
                    ]
                }
            ]));
        }
        if (entry.granted) placed.push({
            i: index,
            e: peek ? {
                ...input,
                faceUp: false
            } : input,
            source: card,
            list: source
        });
        names.push(printedKey(card.name));
    }
    for (const { i, e, source, list } of placed){
        for (const self of [
            true,
            false
        ]){
            (self ? list : hostMain).forEach((a, j)=>{
                if (a.timing !== '成为指示物时' || a.listener !== (self ? '自身' : '宿主') || a.faceUp && e.faceUp === false) return;
                const key = (self ? 'self:' + i : 'host') + ':' + j;
                if (a.once && used.has(key)) return;
                const slot = key + ':' + i;
                emit(self ? source : {
                    name: host
                }, a, slot, i, answers[slot] ?? {});
                if (rides.at(-1)?.choice !== 'done') used.add(key);
            });
        }
    }
    rides.sort((a, b)=>a.index - b.index);
    if (rides.length > 150) throw Error('登记的触发能力太多，请先标记已处理的能力。');
    return {
        names,
        power,
        events,
        rides,
        manual,
        peeks
    };
}
