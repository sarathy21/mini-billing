// DATABASE: the store room. Bills are kept in a file, so they survive a restart.
import { DatabaseSync } from "node:sqlite";

export const db = new DatabaseSync(process.env.DB_FILE ?? "billing.db");

db.exec(`
  CREATE TABLE IF NOT EXISTS bills (
    id       INTEGER PRIMARY KEY,
    customer TEXT    NOT NULL,
    amount   INTEGER NOT NULL
  )
`);
