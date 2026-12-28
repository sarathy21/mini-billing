// BACKEND: the kitchen. It takes requests, checks them and talks to the database.
import { randomUUID } from "node:crypto";
import express from "express";
import { db } from "./db.js";

export const app = express();
app.use(express.json()); // lets us read JSON sent by the browser
app.use(express.static("public")); // sends the files in public/ to the browser

// Who is logged in: session id -> tenant id
// shortcut: kept in memory, so a restart logs everyone out; use a table before going live
const sessions = new Map();

const getSessionId = (req) => req.headers.cookie?.match(/(?:^|; )session=([^;]+)/)?.[1];

// The security guard: finds the shop from OUR session, never from what the browser says
function requireLogin(req, res, next) {
  const tenantId = sessions.get(getSessionId(req));
  if (!tenantId) return res.status(401).json({ error: "Please choose a shop first" });
  req.tenantId = tenantId;
  next();
}

// List the shops for the practice login screen
app.get("/api/shops", (req, res) => {
  res.json(db.prepare("SELECT id, name FROM tenants").all());
});

// PRACTICE LOGIN: no password, anyone can pick any shop. Part 3 replaces it with OAuth.
app.post("/api/login", (req, res) => {
  const shopId = req.body?.shopId;
  const shop = Number.isSafeInteger(shopId) && db.prepare("SELECT id FROM tenants WHERE id = ?").get(shopId);
  if (!shop) return res.status(400).json({ error: "Unknown shop" });

  const sessionId = randomUUID(); // random, so nobody can guess it
  sessions.set(sessionId, shop.id);
  res.cookie("session", sessionId, { httpOnly: true, sameSite: "lax" });
  res.status(204).end();
});

app.post("/api/logout", (req, res) => {
  sessions.delete(getSessionId(req));
  res.clearCookie("session");
  res.status(204).end();
});

// Which shop am I?
app.get("/api/me", requireLogin, (req, res) => {
  res.json(db.prepare("SELECT name FROM tenants WHERE id = ?").get(req.tenantId));
});

// Get the bills of this shop only
app.get("/api/bills", requireLogin, (req, res) => {
  res.json(
    db
      .prepare("SELECT bill_no, customer, amount FROM bills WHERE tenant_id = ? ORDER BY bill_no DESC")
      .all(req.tenantId),
  );
});

// Save a new bill for this shop
app.post("/api/bills", requireLogin, (req, res) => {
  const { customer, amount } = req.body ?? {};

  // Never trust the browser: check the data before saving it
  if (typeof customer !== "string" || !customer.trim()) {
    return res.status(400).json({ error: "Customer name is required" });
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return res.status(400).json({ error: "Amount must be a whole number above 0" });
  }

  // Next number = this shop's highest bill_no + 1 (or 1 if it has no bills yet)
  // The ? marks keep user input separate from the SQL, which stops SQL injection
  const bill = db
    .prepare(`
      INSERT INTO bills (tenant_id, bill_no, customer, amount)
      VALUES (?, (SELECT COALESCE(MAX(bill_no), 0) + 1 FROM bills WHERE tenant_id = ?), ?, ?)
      RETURNING bill_no, customer, amount
    `)
    .get(req.tenantId, req.tenantId, customer.trim(), amount);
  res.status(201).json(bill);
});

// Start the server, except when the test file imports this one
if (import.meta.main ?? process.argv[1]?.endsWith("server.js")) {
  app.listen(3000, "127.0.0.1", () => console.log("Open http://localhost:3000"));
}
