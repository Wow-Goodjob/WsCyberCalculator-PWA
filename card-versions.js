import { cachedFamily } from './online.js';
import { normalize } from './search.js';
export function cardVersions(db) {
    const find = db.prepare('SELECT * FROM cards WHERE code=?');
    const entries = db.prepare('SELECT * FROM cards ORDER BY code');
    const link = db.prepare('INSERT OR REPLACE INTO card_versions(code,card_code) VALUES (?,?)');
    const aliases = db.prepare('SELECT code FROM card_versions WHERE card_code=? ORDER BY code');
    const linked = db.prepare('SELECT card_code FROM card_versions WHERE code=?');
    function resolve(code) {
        const exact = find.get(code);
        if (exact) return String(exact.code);
        return String(linked.get(code)?.card_code ?? code);
    }
    function remember(family) {
        for (const version of family.versions){
            if (version.toUpperCase() === family.code.toUpperCase() || find.get(version)) continue;
            link.run(version, family.code);
        }
    }
    function list(code) {
        return [
            code,
            ...aliases.all(code).map((r)=>String(r.code))
        ];
    }
    async function canonical(code) {
        const known = resolve(code);
        if (known !== code || find.get(code)) return known;
        const family = await cachedFamily(code);
        return family?.code ?? code;
    }
    async function rememberCode(code) {
        const family = await cachedFamily(code);
        if (family?.code === code) remember(family);
    }
    async function migrate() {
        const groups = new Map();
        for (const row of entries.all()){
            const family = await cachedFamily(row.code);
            if (!family) continue;
            const group = groups.get(family.code) ?? {
                family,
                rows: []
            };
            group.rows.push(row);
            groups.set(family.code, group);
        }
        if (!groups.size) return;
        db.exec('BEGIN IMMEDIATE');
        try {
            for (const { family, rows } of groups.values()){
                const confirmed = rows.filter((r)=>r.configured);
                const fingerprint = (r)=>JSON.stringify([
                        r.soul,
                        r.type,
                        r.events,
                        r.icons
                    ]);
                if (new Set(confirmed.map(fingerprint)).size > 1) {
                    if (find.get(family.code)) remember(family);
                    continue;
                }
                const chosen = confirmed.find((r)=>r.code === family.code) ?? confirmed[0] ?? rows.find((r)=>r.code === family.code) ?? rows[0];
                const mergedAliases = rows.length === 1 ? chosen.aliases : [
                    ...new Set(rows.flatMap((r)=>r.aliases.split(/[,，、;；]/).map((a)=>a.trim()).filter(Boolean)))
                ].join(',');
                for (const row of rows)if (row.code !== chosen.code) db.prepare('DELETE FROM cards WHERE code=?').run(row.code);
                if (chosen.code !== family.code || mergedAliases !== chosen.aliases) db.prepare('UPDATE cards SET code=?,aliases=? WHERE code=?').run(family.code, mergedAliases, chosen.code);
                remember(family);
            }
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    }
    function exactSearch(query) {
        const key = normalize(query);
        if (!key) return;
        const direct = find.get(query) ?? find.get(resolve(query));
        if (direct) return direct;
        const codes = new Set(entries.all().filter((r)=>normalize(String(r.code)) === key).map((r)=>String(r.code)));
        for (const version of db.prepare('SELECT * FROM card_versions').all())if (normalize(String(version.code)) === key) codes.add(String(version.card_code));
        return codes.size === 1 ? find.get([
            ...codes
        ][0]) : undefined;
    }
    return {
        resolve,
        canonical,
        rememberCode,
        migrate,
        list,
        exactSearch
    };
}
