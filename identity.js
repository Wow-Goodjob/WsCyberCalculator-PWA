export const printedKey = (s)=>s.normalize('NFKC').trim().replace(/\s+/g, '');
const numberKey = (s)=>printedKey(s).replace(/[－−–—]/g, '-').toUpperCase();
export function createIdentities(rows, local = [], versions = []) {
    const byName = new Map(), byCode = new Map(), aliases = new Map();
    function add(r) {
        const id = numberKey(r.code);
        if (!id || !r.name || byCode.has(id)) return;
        const key = printedKey(r.name), list = byName.get(key) ?? [];
        let group = list.find((g)=>g.type === r.type);
        if (!group) {
            group = {
                name: r.name,
                code: r.baseCode || r.code,
                codes: [],
                type: r.type
            };
            list.push(group);
            byName.set(key, list);
        }
        const base = r.baseCode || r.code;
        if (!group.codes.includes(base)) group.codes.push(base);
        byCode.set(id, group);
    }
    for (const r of rows)add(r);
    for (const r of local){
        add(r);
        const g = byCode.get(numberKey(r.code));
        if (!g) continue;
        for (const label of [
            r.name,
            ...(r.aliases ?? '').split(/[,，、;；\n]/)
        ]){
            const k = printedKey(label);
            if (!k || byName.has(k)) continue;
            const bucket = aliases.get(k) ?? new Set();
            bucket.add(g);
            aliases.set(k, bucket);
        }
    }
    for (const v of versions){
        const g = byCode.get(numberKey(v.card_code)), id = numberKey(v.code);
        if (g && !byCode.has(id)) byCode.set(id, g);
    }
    const compare = (a, b)=>a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
    for (const groups of byName.values())for (const g of groups){
        g.codes.sort(compare);
        g.code = g.codes[0];
    }
    function lookup(input, type) {
        if (!input) return;
        const direct = byCode.get(numberKey(input));
        if (direct) return !type || direct.type === type ? direct : undefined;
        const key = printedKey(input);
        const all = byName.get(key) ?? [
            ...aliases.get(key) ?? []
        ];
        const found = type ? all.filter((g)=>g.type === type) : all;
        if (!found.length) return;
        if (found.length > 1) return;
        return found[0];
    }
    return {
        lookup
    };
}
let catalog;
export function useIdentities(data) {
    catalog = data;
}
export function cardId(text, type) {
    return catalog?.lookup(text, type)?.code ?? text.trim();
}
export function sameName(a, b, kind) {
    const x = catalog?.lookup(a, kind), y = catalog?.lookup(b, kind);
    if (x && y) return x === y;
    if (x || y) return printedKey(x?.name ?? a) === printedKey(y?.name ?? b);
    return printedKey(a) === printedKey(b);
}
export function describesCard(ref, c) {
    const expected = catalog?.lookup(ref, c.type);
    const actual = c.code && catalog?.lookup(c.code);
    if (expected && actual) return expected === actual;
    if (c.code && numberKey(c.code) === numberKey(ref)) return true;
    return sameName(ref, c.name, c.type);
}
export function describeRef(input, type) {
    const group = catalog?.lookup(input, type);
    return group ? {
        input,
        code: group.code,
        name: group.name,
        type: group.type,
        codes: group.codes
    } : {
        input
    };
}
export function mapReferences(rows, resolve = (s, t)=>cardId(s, t)) {
    const list = structuredClone(rows);
    function visit(obj) {
        if (!obj || typeof obj !== 'object') return;
        if (Array.isArray(obj)) {
            obj.forEach(visit);
            return;
        }
        if (Array.isArray(obj.names)) obj.names = [
            ...new Set(obj.names.map((s)=>resolve(s)))
        ];
        if (obj.standbyName) obj.standbyName = resolve(obj.standbyName, '高潮卡');
        if (obj.op === 'standby') obj.cx = resolve(obj.cx, '高潮卡');
        if (obj.kind === 'CX联动') obj.name = resolve(obj.name, '高潮卡');
        if (obj.kind === '其他前列角色') obj.name = resolve(obj.name, '角色卡');
        for (const v of Object.values(obj))visit(v);
    }
    visit(list);
    return list;
}
export function referenceList(rows) {
    const refs = new Map();
    mapReferences(rows, (s, t)=>{
        const item = describeRef(s, t);
        refs.set(s, item);
        return s;
    });
    return [
        ...refs.values()
    ];
}
