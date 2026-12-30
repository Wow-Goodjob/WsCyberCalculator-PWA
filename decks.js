import { importDeck } from './online.js';
export function openDecks(db, path) {
    db.exec(`
    CREATE TABLE IF NOT EXISTS decks (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1))
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_deck ON decks(active) WHERE active=1;
    CREATE TABLE IF NOT EXISTS deck_cards (
      deck_id INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
      card_code TEXT NOT NULL COLLATE NOCASE,
      quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 50),
      position INTEGER NOT NULL CHECK(position>=0),
      PRIMARY KEY(deck_id,card_code),
      UNIQUE(deck_id,position)
    ) STRICT;
  `);
    const insert = db.prepare('INSERT INTO decks(name) VALUES (?)');
    const insertCard = db.prepare('INSERT INTO deck_cards(deck_id,card_code,quantity,position) VALUES (?,?,?,?)');
    const find = db.prepare('SELECT id,name,active FROM decks WHERE id=?');
    const active = db.prepare('SELECT id,name,active FROM decks WHERE active=1');
    const entries = db.prepare('SELECT card_code AS id,quantity AS n FROM deck_cards WHERE deck_id=? ORDER BY position');
    function transaction(work) {
        db.exec('BEGIN IMMEDIATE');
        try {
            const result = work();
            db.exec('COMMIT');
            return result;
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    }
    function setActive(id) {
        db.exec('UPDATE decks SET active=0 WHERE active=1');
        if (id !== null) db.prepare('UPDATE decks SET active=1 WHERE id=?').run(id);
    }
    function add(name, items) {
        if (!name.trim() || name.length > 120) throw Error('请填写 1 至 120 字的卡组名称。');
        if (!items.length || items.some((c)=>typeof c.id !== 'string' || !c.id.trim() || !Number.isInteger(c.n) || c.n < 1 || c.n > 50) || items.reduce((n, c)=>n + c.n, 0) > 50) throw Error('卡组卡号或数量无效。');
        if (db.prepare('SELECT id FROM decks WHERE name=?').get(name)) throw Error('已存在同名卡组，请修改卡组名称。');
        const id = Number(insert.run(name).lastInsertRowid);
        items.forEach((c, i)=>insertCard.run(id, c.id, c.n, i));
        return id;
    }
    if (db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='active_deck'").get()) {
        transaction(()=>{
            const old = db.prepare('SELECT data FROM main.active_deck WHERE id=1').get();
            if (old) {
                const items = JSON.parse(String(old.data)).items;
                let name = '已导入卡组', suffix = 1;
                while(db.prepare('SELECT id FROM decks WHERE name=?').get(name))name = '已导入卡组 ' + ++suffix;
                setActive(add(name, items));
            }
            db.exec('DROP TABLE main.active_deck');
        });
    }
    async function hydrate(row) {
        if (!row) return null;
        const items = entries.all(row.id);
        const deck = await importDeck(items.map((c)=>c.id + ' x' + c.n).join('\n'));
        return {
            ...deck,
            deckId: row.id,
            deckName: row.name
        };
    }
    function requireDeck(id) {
        const row = find.get(id);
        if (!row) throw Error('卡组不存在，请重新加载。');
        return row;
    }
    return {
        list: ()=>db.prepare(`SELECT d.id,d.name,d.active,SUM(c.quantity) AS total
      FROM decks d JOIN deck_cards c ON d.id=c.deck_id GROUP BY d.id ORDER BY d.name`).all(),
        current: ()=>hydrate(active.get()),
        async save (name, text) {
            const deck = await importDeck(text);
            const id = transaction(()=>{
                const id = add(name, deck.items);
                setActive(id);
                return id;
            });
            return {
                ...deck,
                deckId: id,
                deckName: name
            };
        },
        async select (id) {
            const deck = await hydrate(requireDeck(id));
            transaction(()=>{
                requireDeck(id);
                setActive(id);
            });
            return deck;
        },
        clear: ()=>transaction(()=>setActive(null)),
        rename (id, name) {
            requireDeck(id);
            if (!name.trim() || name.length > 120) throw Error('请填写 1 至 120 字的卡组名称。');
            if (db.prepare('SELECT id FROM decks WHERE name=? AND id<>?').get(name, id)) throw Error('已存在同名卡组。');
            db.prepare('UPDATE decks SET name=? WHERE id=?').run(name, id);
        },
        delete (id) {
            requireDeck(id);
            transaction(()=>db.prepare('DELETE FROM decks WHERE id=?').run(id));
        }
    };
}
