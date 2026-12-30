export function checkMain(input) {
    if (!Array.isArray(input) || input.length > 12) throw Error('主阶段能力最多 12 条。');
    const check = (ok)=>{
        if (!ok) throw Error('主阶段时机、动作或参数无效，请核对草稿。');
    };
    const keys = (o, valid)=>check(o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k)=>valid.includes(k)));
    const num = (n, max)=>check(Number.isInteger(n) && n >= 1 && n <= max);
    for (const a of input){
        keys(a, [
            'timing',
            'listener',
            'target',
            'faceUp',
            'once',
            'optional',
            'options'
        ]);
        check([
            '登场',
            '搭乘',
            '成为指示物时'
        ].includes(a.timing));
        if (a.timing === '成为指示物时') check([
            '自身',
            '宿主'
        ].includes(a.listener));
        else check(a.listener === undefined && a.faceUp === undefined && a.once === undefined);
        if (a.timing === '搭乘') check(typeof a.target === 'string' && a.target.trim() && a.target.length <= 160);
        else check(a.target === undefined);
        for (const k of [
            'once',
            'faceUp',
            'optional'
        ])check(a[k] === undefined || typeof a[k] === 'boolean');
        check(a.options && typeof a.options === 'object' && !Array.isArray(a.options) && Object.keys(a.options).length > 0 && Object.keys(a.options).length <= 4);
        for (const [key, steps] of Object.entries(a.options)){
            check(/^[a-z][a-zA-Z0-9]{0,20}$/.test(key) && key !== 'done' && key !== 'constructor');
            check(Array.isArray(steps) && steps.length && steps.length <= 10);
            let looked = false;
            for (const s of steps){
                check(s && typeof s === 'object');
                switch(s.op){
                    case 'lookOwnTop':
                        keys(s, [
                            'op',
                            'limit',
                            'destinations'
                        ]);
                        num(s.limit, 10);
                        check(!looked && Array.isArray(s.destinations) && s.destinations.length && s.destinations.every((d)=>d === 'top' || s.limit === 1 && [
                                'room',
                                'bottom'
                            ].includes(d)));
                        check(steps.length === steps.indexOf(s) + 1 || steps[steps.indexOf(s) + 1].op !== 'orderOwnTop' || s.destinations.length === 1 && s.destinations[0] === 'top');
                        if (s.limit > 1) check(steps[steps.indexOf(s) + 1]?.op === 'orderOwnTop');
                        looked = true;
                        break;
                    case 'orderOwnTop':
                        keys(s, [
                            'op'
                        ]);
                        check(steps[steps.indexOf(s) - 1]?.op === 'lookOwnTop');
                        break;
                    case 'washStock':
                        keys(s, [
                            'op'
                        ]);
                        break;
                    case 'power':
                        keys(s, [
                            'op',
                            'amount'
                        ]);
                        num(s.amount, 100000);
                        break;
                    case 'damage':
                        keys(s, [
                            'op',
                            'points',
                            'times'
                        ]);
                        num(s.points, 10);
                        num(s.times ?? 1, 10);
                        break;
                    case 'recoverRole':
                        keys(s, [
                            'op',
                            'limit',
                            'trait',
                            'destinations'
                        ]);
                        num(s.limit, 10);
                        check(typeof s.trait === 'string' && s.trait.length <= 100 && Array.isArray(s.destinations) && s.destinations.length && s.destinations.every((d)=>[
                                'stock',
                                'hand'
                            ].includes(d)));
                        break;
                    default:
                        throw Error('未知主阶段动作。');
                }
            }
            check(steps.filter((s)=>s.op === 'recoverRole').length <= 1);
        }
    }
    if (input.filter((a)=>a.timing === '搭乘').length > 1) throw Error('搭乘的选项请放在同一能力中。');
    return structuredClone(input);
}
export function recognizeMain(effect) {
    const result = [];
    for (const original of effect.split(/<br\s*\/?>|\r?\n/i)){
        const line = original.normalize('NFKC').replace(/\s/g, '').replaceAll('控室', '休息室').replaceAll('牌库', '卡组').replaceAll('卡组顶端', '卡组顶').replaceAll('查看', '看').replaceAll('这张卡', '此卡').replaceAll('放置至', '放置到').replaceAll('放置于', '放置到').replaceAll('作为标记', '作为指示物').replaceAll('每回合1次', '一回合1次').replaceAll('这个能力1回合最多发动1次', '这个能力1回合至多发动1次').replaceAll('这个能力一回合最多发动一次', '这个能力1回合至多发动1次');
        const ride = line.match(/^【起】(?:搭乘|搭载)\[此卡[^\]]*作为你其他的?「([^」]+)」的(?:标记|指示物)\](.+)$/);
        const entry = line.match(/^【自】此卡从手牌(?:放置到|登上)舞台时,(.*)$/);
        const attached = line.replace('【每回合1次】', '【一回合1次】').match(/^【自】(这个能力1回合至多发动1次。|【一回合1次】)?(正面朝上的?)?(?:你的卡|此卡)?(?:作为)?(?:指示物|标记)(?:被)?(?:放置到|放置在)此卡(?:的)?下方时,(.+)$/);
        const source = line.replace('此卡作为指示物被放置在', '此卡作为指示物被放置到').replace('此卡被作为', '此卡作为').replace('此卡被放置在', '此卡被放置到').match(/^【自】(【一回合1次】)?此卡(?:被|正面朝上)?(?:成为|作为)(?:你其他角色的|其他角色的)?(?:指示物|标记)(?:被?放置到(?:你其他|其他|那个)角色的?下方)?时,(.+)$/) ?? line.match(/^【自】(【一回合1次】)?此卡(?:被)?放置到(?:你其他|其他|那个)角色的?下方作为(?:指示物|标记)时,(.+)$/);
        if (!ride && !entry && !attached && !source) continue;
        const body = ride?.[2] ?? entry?.[1] ?? attached?.[3] ?? source[2];
        const meta = ride ? {
            timing: '搭乘',
            target: ride[1]
        } : entry ? {
            timing: '登场'
        } : {
            timing: '成为指示物时',
            listener: attached ? '宿主' : '自身',
            ...attached?.[2] ? {
                faceUp: true
            } : {},
            ...attached?.[1] || source?.[1] ? {
                once: true
            } : {}
        };
        const optional = /^你可以/.test(body);
        if (ride && body.includes('以下2个效果中选择1个') && !/^你从以下2个效果中选择1个执行。『[^』]*』『[^』]*』$/.test(body)) continue;
        const choices = body.includes('以下2个效果中选择1个') ? [
            ...body.matchAll(/『([^』]+)』/g)
        ].map((m)=>m[1]) : [
            body
        ];
        if (choices.length !== (body.includes('以下2个效果中选择1个') ? 2 : 1)) continue;
        const options = {};
        for (const branch of choices){
            const steps = [];
            let text = branch.replace(/^你(?:可以)?/, '').replace(/。\(发生伤害取消\)$/, '。');
            while(text){
                const order = text.match(/^看自己的?卡组顶(至多)?([1-9]|10)张卡,按(?:喜欢|任意|你喜欢)的?顺序(?:放回|放置到|返回)卡组顶[。,]/);
                const single = text.match(/^看自己的?卡组顶1张卡,(?:把它|将那张卡)?(?:放置到|放回|返回)(?:自己的?)?卡组顶((?:(?:、|或)(?:卡组底|休息室|卡组顶))*)[。,]/);
                const wash = text.match(/^对手将自己的费用全部放置到休息室,从自己的卡组顶将相同张数的卡放置到库存区。/);
                const back = text.match(/^从自己的?休息室选择(?:至多)?(\d+)张(?:《([^》]+)》的)?角色卡返回手牌(或放置到库存区)?。/);
                const boost = text.match(/^(?:那个回合中,)?(?:此卡|那个角色)的战斗力\+(\d+)。/);
                const shot = text.match(/^(?:你)?(?:给|给予)对手造成(?:(\d+)次)?(\d+)点伤害。/);
                const matched = order || single || wash || back || boost || shot;
                if (!matched) {
                    steps.length = 0;
                    break;
                }
                if (order) steps.push({
                    op: 'lookOwnTop',
                    limit: Number(order[2]),
                    destinations: [
                        'top'
                    ]
                }, {
                    op: 'orderOwnTop'
                });
                if (single) steps.push({
                    op: 'lookOwnTop',
                    limit: 1,
                    destinations: [
                        'top',
                        ...single[1].includes('卡组底') ? [
                            'bottom'
                        ] : [],
                        ...single[1].includes('休息室') ? [
                            'room'
                        ] : []
                    ]
                });
                if (wash) steps.push({
                    op: 'washStock'
                });
                if (back) steps.push({
                    op: 'recoverRole',
                    limit: Number(back[1]),
                    trait: back[2] ?? '',
                    destinations: back[3] ? [
                        'hand',
                        'stock'
                    ] : [
                        'hand'
                    ]
                });
                if (boost && source && text.includes('此卡的战斗力')) {
                    steps.length = 0;
                    break;
                }
                if (boost) steps.push({
                    op: 'power',
                    amount: Number(boost[1])
                });
                if (shot) steps.push({
                    op: 'damage',
                    points: Number(shot[2]),
                    times: Number(shot[1] ?? 1)
                });
                text = text.slice(matched[0].length).replace(/^你/, '');
            }
            if (!steps.length) break;
            const key = steps.some((s)=>s.op === 'washStock') ? 'stock' : steps.some((s)=>s.op === 'orderOwnTop') ? 'order' : steps[0].op === 'recoverRole' ? 'recover' : 'apply';
            options[key] = steps;
        }
        if (Object.keys(options).length === choices.length && Object.values(options).every((s)=>s.filter((a)=>a.op === 'lookOwnTop').length <= 1)) result.push({
            ...meta,
            ...optional ? {
                optional: true
            } : {},
            options
        });
    }
    try {
        return checkMain(result);
    } catch  {
        return [];
    }
}
