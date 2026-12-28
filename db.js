// DATABASE: the store room. Data is kept in a file, so it survives a restart.
import { DatabaseSync } from "node:sqlite";

export const db = new DatabaseSync(process.env.DB_FILE ?? "billing.db");

// Tenants: each shop that uses our app
db.exec(`
  CREATE TABLE IF NOT EXISTS tenants (
    id   INTEGER PRIMARY KEY,
    name TEXT    NOT NULL
  );
  INSERT OR IGNORE INTO tenants (id, name) VALUES (1, 'Shop A'), (2, 'Shop B');
`);

// Users: the people who log in. Each one belongs to a shop.
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id          INTEGER PRIMARY KEY,
    provider    TEXT    NOT NULL, -- where they log in, for example 'github'
    provider_id TEXT    NOT NULL, -- their id there; names can change, this never does
    name        TEXT    NOT NULL,
    tenant_id   INTEGER NOT NULL REFERENCES tenants(id),
    role        TEXT    NOT NULL CHECK (role IN ('owner', 'cashier')),
    UNIQUE (provider, provider_id)
  );
`);

const columnsOf = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

// Part 3 users had no role. Each was alone in their shop, so they become its owner.
if (!columnsOf("users").includes("role")) {
  db.exec(`
    BEGIN;
    ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'cashier' CHECK (role IN ('owner', 'cashier'));
    UPDATE users SET role = 'owner';
    COMMIT;
  `);
}

// Invites: one-time links that let a cashier join a shop
db.exec(`
  CREATE TABLE IF NOT EXISTS invites (
    token      TEXT    PRIMARY KEY,
    tenant_id  INTEGER NOT NULL REFERENCES tenants(id),
    expires_at INTEGER NOT NULL
  );
`);

const createBills = `
  CREATE TABLE IF NOT EXISTS bills (
    id        INTEGER PRIMARY KEY,                     -- our own number, never shown
    tenant_id INTEGER NOT NULL REFERENCES tenants(id), -- which shop owns this bill
    bill_no   INTEGER NOT NULL,                        -- each shop counts 1, 2, 3...
    customer  TEXT    NOT NULL,
    amount    INTEGER NOT NULL,
    deleted   INTEGER NOT NULL DEFAULT 0,              -- 1 = hidden, but its number is never reused
    UNIQUE (tenant_id, bill_no)                        -- no repeated number inside a shop
  );
`;

// Tables made by an older version have no bill_no. Rebuild them and keep every bill.
const columns = columnsOf("bills");

if (columns.length > 0 && !columns.includes("bill_no")) {
  // Part 1 bills had no owner either, so they go to Shop A (id 1)
  const owner = columns.includes("tenant_id") ? "tenant_id" : "1";
  // BEGIN...COMMIT means all of it happens or none of it, so no bill gets lost
  db.exec(`
    BEGIN;
    ALTER TABLE bills RENAME TO old_bills;
    ${createBills}
    INSERT INTO bills (id, tenant_id, bill_no, customer, amount)
      SELECT id, ${owner}, ROW_NUMBER() OVER (PARTITION BY ${owner} ORDER BY id), customer, amount
      FROM old_bills;
    DROP TABLE old_bills;
    COMMIT;
  `);
} else {
  db.exec(createBills);
}

// Part 3 bills could not be deleted
if (!columnsOf("bills").includes("deleted")) {
  db.exec("ALTER TABLE bills ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0");
}
