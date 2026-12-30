import { cardEvents } from './events.js';
import { extractRequirements } from './battle.js';
import { storedAbility, containsLegacyZone } from './actions.js';
import { isDeepStrictEqual } from './storage.js';
function hasImplicitReveal(actions) {
    return actions.some((a)=>a.op === 'reveal' && a.side === undefined && a.zone === undefined || a.op === 'if' && (hasImplicitReveal(a.then) || hasImplicitReveal(a.else ?? [])) || a.op === 'repeat' && hasImplicitReveal(a.actions));
}
export function migrateAbilities(db) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const save = db.prepare('UPDATE cards SET events=? WHERE code=?');
        for (const r of db.prepare('SELECT code,type,events FROM cards').all()){
            const rows = JSON.parse(String(r.events));
            if (rows.every((e)=>Array.isArray(e.actions) && !containsLegacyZone(e.actions) && !hasImplicitReveal(e.actions))) continue;
            const normalized = cardEvents(rows, String(r.type));
            const encoded = JSON.stringify(normalized.map(storedAbility));
            const check = cardEvents(JSON.parse(encoded), String(r.type));
            if (!isDeepStrictEqual(JSON.parse(JSON.stringify(normalized)), JSON.parse(JSON.stringify(check)))) throw Error('动作迁移校验失败：' + r.code);
            save.run(encoded, r.code);
        }
        db.exec('COMMIT');
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
}
export function fixedDamageEvents(before, after, requirement) {
    if (!Array.isArray(before) || !Array.isArray(after) || typeof requirement !== 'string' || requirement.length > 200 || [
        ...before,
        ...after
    ].some((x)=>!Number.isInteger(x) || x < 1 || x > 6)) throw Error('旧版追加伤害或发动条件无效。');
    const optional = requirement.trim() !== '无条件';
    const rows = [];
    for (const [timing, packets] of [
        [
            '攻击时',
            before
        ],
        [
            '攻击后',
            after
        ]
    ]){
        for (const x of packets){
            const previous = rows.at(-1);
            if (previous && previous.timing === timing && previous.x === x && previous.repeat < 10) previous.repeat++;
            else rows.push({
                kind: '伤害（不判定）',
                x,
                repeat: 1,
                timing,
                when: '始终',
                optional,
                condition: optional ? requirement.trim() : ''
            });
        }
    }
    if (optional && rows.length > 1) {
        for (const row of rows){
            row.activation = 1;
            if (row.timing !== rows[0].timing) {
                row.executeAt = '攻击后';
                row.timing = rows[0].timing;
            }
        }
    }
    return cardEvents(rows);
}
export function migrateDamage(db) {
    const columns = db.prepare('PRAGMA table_info(cards)').all().map((r)=>r.name);
    const legacy = [
        'before_damage',
        'after_damage',
        'requirement'
    ].filter((name)=>columns.includes(name));
    if (!legacy.length) return;
    db.exec('BEGIN IMMEDIATE');
    try {
        const update = db.prepare('UPDATE cards SET events=? WHERE code=?');
        for (const row of db.prepare('SELECT * FROM cards').all()){
            const before = JSON.parse(String(row.before_damage ?? '[]')), after = JSON.parse(String(row.after_damage ?? '[]'));
            const events = fixedDamageEvents(before, after, row.requirement ?? '');
            if (!events.length) continue;
            if (row.type === '事件卡' || JSON.parse(String(row.events)).length) throw Error('卡牌 ' + row.code + ' 存在冲突的追加伤害配置，已回滚迁移。');
            update.run(JSON.stringify(events), row.code);
        }
        for (const name of legacy)db.exec('ALTER TABLE cards DROP COLUMN ' + name);
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}
export function migrateStand(db) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const update = db.prepare('UPDATE cards SET events=? WHERE code=?');
        for (const row of db.prepare('SELECT code,type,events FROM cards').all()){
            const events = JSON.parse(String(row.events));
            if (!events.some((a)=>[
                    '再立',
                    '待机竖置'
                ].includes(a.kind))) continue;
            update.run(JSON.stringify(cardEvents(events, String(row.type))), row.code);
        }
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}
export function migrateRequirements(db) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const update = db.prepare('UPDATE cards SET events=? WHERE code=?');
        for (const row of db.prepare('SELECT code,events FROM cards').all()){
            const events = JSON.parse(String(row.events));
            let changed = false;
            for (const event of events){
                if (event.requirements !== undefined) continue;
                const requirements = extractRequirements(event.condition ?? '');
                if (requirements.length) {
                    event.requirements = requirements;
                    changed = true;
                }
            }
            if (changed) update.run(JSON.stringify(events), row.code);
        }
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}
