import { pinyin } from './pinyin.js';
const readings = new Map();
function syllables(word) {
    let parts = readings.get(word);
    if (!parts) {
        parts = pinyin(word, {
            type: 'array',
            toneType: 'none'
        }).map((s)=>s.replaceAll('ü', 'v'));
        if (readings.size < 50000) readings.set(word, parts);
    }
    return parts;
}
export function normalize(value) {
    return value.normalize('NFKC').toLowerCase().replace(/[ぁ-ゖ]/g, (c)=>String.fromCharCode(c.charCodeAt(0) + 96)).replace(/[^\p{L}\p{N}]/gu, '');
}
export function searchKeys(code, name, aliases = '') {
    const literal = [
        code,
        name,
        ...aliases.split(/[,，、;；]/)
    ].map(normalize);
    const sounds = literal.slice(1).flatMap((k)=>k.match(/\p{Script=Han}{2,}/gu) || []).map((word)=>{
        const parts = syllables(word);
        return {
            full: parts.join(''),
            han: '.' + parts.join('.') + '.',
            initials: parts.map((s)=>s[0]).join('')
        };
    });
    return {
        literal,
        sounds
    };
}
function nearPattern(q) {
    const chars = Array.from(q);
    if (chars.length < 3 || chars.length > 32 || chars.length < 4 && /^[a-z0-9]+$/.test(q)) return null;
    const options = [];
    for(let i = 0; i < chars.length; i++){
        const left = chars.slice(0, i).join(''), right = chars.slice(i + 1).join('');
        options.push(left + '.?' + right);
        if (i + 1 < chars.length) {
            options.push(left + chars[i] + '.' + right);
            options.push(left + chars[i + 1] + chars[i] + chars.slice(i + 2).join(''));
        }
    }
    return new RegExp(options.join('|'), 'u');
}
function withinTwo(q, text) {
    if (text.length < q.length - 2) return false;
    let prev = new Uint16Array(q.length + 1), next = new Uint16Array(q.length + 1);
    for(let i = 1; i <= q.length; i++)prev[i] = i;
    for (const ch of text){
        for(let i = 1; i <= q.length; i++)next[i] = Math.min(prev[i] + 1, next[i - 1] + 1, prev[i - 1] + Number(q[i - 1] !== ch));
        if (next[q.length] <= 2) return true;
        [prev, next] = [
            next,
            prev
        ];
    }
    return false;
}
export function rankCards(rows, query, limit) {
    const q = normalize(query);
    if (!q && query.trim()) return [];
    const near = nearPattern(q);
    const han = /^\p{Script=Han}{2,32}$/u.test(q) ? '.' + syllables(q).join('.') + '.' : '';
    const latin = /^[a-z]{2,64}$/.test(q);
    const allowTwo = q.length >= 5 && q.length <= 32 && !/\d/.test(q);
    const hits = [];
    for (const row of rows){
        const { keys: { literal: keys, sounds }, ...card } = row;
        let score = keys[0] === q ? 0 : keys.includes(q) ? 1 : keys.some((k)=>k.startsWith(q)) ? 2 : keys.some((k)=>k.includes(q)) ? 3 : 4;
        if (score === 4) {
            if (han && sounds.some((s)=>s.han.includes(han))) score = 4;
            else if (latin && sounds.some((s)=>s.full.includes(q))) score = 4;
            else if (latin && sounds.some((s)=>s.initials.includes(q))) score = 5;
            else if (near && keys.some((k)=>near.test(k))) score = 6;
            else if (allowTwo && keys.slice(1).some((k)=>withinTwo(q, k))) score = 7;
            else continue;
        }
        hits.push({
            card,
            score
        });
    }
    return hits.sort((a, b)=>a.score - b.score).slice(0, limit).map(({ card, score })=>({
            ...card,
            approximate: score >= 4,
            phonetic: score === 4 || score === 5,
            exactCode: score === 0
        }));
}
