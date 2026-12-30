export const isPeek = (kind)=>kind === '摩卡' || kind === '假摩卡';
export const hasSelection = (kind)=>isPeek(kind) || kind === '反洗' || kind === '做顶';
export function selectionFor(kind, x, value, fromModel = false) {
    if (!hasSelection(kind)) {
        if (value !== undefined) throw Error(kind + ' 不接受自由选牌配置。排潮反洗只能留潮。');
        return;
    }
    const peek = isPeek(kind);
    if (value === undefined && !fromModel) return {
        chooser: '我方',
        mode: '至多',
        target: '任意',
        strategy: '留潮在控室',
        ...peek ? {
            count: x,
            lookMode: '至多'
        } : {}
    };
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(kind + ' 缺少选牌规则，请核对原文。');
    const fields = [
        'chooser',
        'mode',
        'target',
        ...!fromModel ? [
            'strategy'
        ] : [],
        ...peek ? [
            'count',
            'lookMode'
        ] : []
    ];
    if (Object.keys(value).some((k)=>!fields.includes(k))) throw Error(kind + ' 的选牌字段无效。');
    const { chooser, mode, target, count, lookMode, strategy = chooser === '对手' ? '让潮回牌库' : '留潮在控室' } = value;
    if (![
        '我方',
        '对手'
    ].includes(chooser) || ![
        '至多',
        '必须'
    ].includes(mode) || ![
        '任意',
        '仅潮',
        '仅非潮'
    ].includes(target) || ![
        '留潮在控室',
        '让潮回牌库'
    ].includes(strategy)) throw Error('请核对选牌方、数量限制、卡种与选牌策略。');
    if (peek && (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > x || !lookMode || ![
        '至多',
        '必须'
    ].includes(lookMode))) throw Error('请核对查看方式。送控室张数须在 1 和查看张数之间。');
    return {
        chooser,
        mode,
        target,
        strategy,
        ...peek ? {
            count,
            lookMode
        } : {}
    };
}
export function choose(rule, limit, total, cx, toRoom) {
    const wantCx = toRoom === (rule.strategy === '留潮在控室');
    const availableCx = rule.target === '仅非潮' ? 0 : cx;
    const availablePlain = rule.target === '仅潮' ? 0 : total - cx;
    const first = Math.min(limit, wantCx ? availableCx : availablePlain);
    const rest = rule.mode === '必须' ? Math.min(limit - first, wantCx ? availablePlain : availableCx) : 0;
    return {
        amount: first + rest,
        cx: wantCx ? first : rest
    };
}
export function arrange(rule, total, cx) {
    const plain = '0'.repeat(total - cx), climax = '1'.repeat(cx);
    return rule.strategy === '留潮在控室' ? plain + climax : climax + plain;
}
