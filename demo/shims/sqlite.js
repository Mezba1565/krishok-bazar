// node:sqlite's DatabaseSync API on top of sql.js (SQLite compiled to JavaScript).
// The demo bootstrap loads sql.js first and puts it on globalThis.SQL.

export class DatabaseSync {
  constructor() {
    const saved = globalThis.KB_DB_BYTES;
    this.db = saved ? new globalThis.SQL.Database(saved) : new globalThis.SQL.Database();
    this.generation = 0; // sql.js frees every statement on export(), so statements re-prepare after one
  }
  exec(sql) { this.db.exec(sql); }
  prepare(sql) {
    const self = this;
    const db = this.db;
    let stmt = null;
    let gen = -1;
    const bind = args => {
      if (gen !== self.generation) { stmt = db.prepare(sql); gen = self.generation; }
      stmt.reset();
      if (args.length) stmt.bind(args.map(a => (a === undefined ? null : a)));
    };
    return {
      get(...args) {
        bind(args);
        const row = stmt.step() ? stmt.getAsObject() : undefined;
        stmt.reset();
        return row;
      },
      all(...args) {
        bind(args);
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        stmt.reset();
        return rows;
      },
      run(...args) {
        bind(args);
        while (stmt.step()) { /* run to the end */ }
        stmt.reset();
        const changes = db.getRowsModified();
        const id = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
        return { changes, lastInsertRowid: id };
      },
    };
  }
  export() {
    const bytes = this.db.export();
    this.generation += 1;
    return bytes;
  }
  close() {}
}
