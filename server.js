// BACKEND: the kitchen. It takes requests, checks them and talks to the database.
import { randomUUID } from "node:crypto";
import express from "express";
import { db } from "./db.js";
import { finishLogin, isConfigured, startLogin } from "./oauth.js";

export const app = express();
app.use(express.json()); // lets us read JSON sent by the browser
app.use(express.static("public")); // sends the files in public/ to the browser

// Who is logged in: session id -> user id
// shortcut: kept in memory, so a restart logs everyone out; use a table before going live
const sessions = new Map();

const getCookie = (req, name) =>
  req.headers.cookie?.split("; ").find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

// httpOnly: JavaScript in the page can't read the cookie, so it is harder to steal
// shortcut: works on localhost only; add secure: true when the app is online with https
const cookieOptions = { httpOnly: true, sameSite: "lax" };

// The security guard: finds the user and shop from OUR session, never from what the browser says
function requireLogin(req, res, next) {
  const userId = sessions.get(getCookie(req, "session"));
  const user = userId && db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  if (!user) return res.status(401).json({ error: "Please log in first" });
  req.user = user;
  req.tenantId = user.tenant_id;
  next();
}

// Find this person, or add them if it is their first login
function findOrCreateUser(provider, { id, name }) {
  const user = db.prepare("SELECT id FROM users WHERE provider = ? AND provider_id = ?").get(provider, id);
  if (user) return user.id;

  // PRACTICE RULE: a new person gets the first shop without users (Shop A, then Shop B).
  // When none is free, they get a new shop. So nobody can join someone else's shop.
  const shop =
    db.prepare("SELECT id FROM tenants WHERE id NOT IN (SELECT tenant_id FROM users) ORDER BY id").get() ??
    db.prepare("INSERT INTO tenants (name) VALUES (?) RETURNING id").get(`${name}'s shop`);
  return db
    .prepare("INSERT INTO users (provider, provider_id, name, tenant_id) VALUES (?, ?, ?, ?) RETURNING id")
    .get(provider, id, name, shop.id).id;
}

// OAuth step 1: send the user to GitHub
app.get("/auth/github", (req, res) => {
  if (!isConfigured()) return res.redirect("/?error=setup");
  const { url, state, verifier } = startLogin();
  // Remember state and verifier in this browser for 10 minutes
  res.cookie("oauth", `${state}.${verifier}`, { ...cookieOptions, maxAge: 10 * 60 * 1000 });
  res.redirect(url);
});

// OAuth step 2: GitHub sends the user back here with a one-time code
app.get("/auth/github/callback", async (req, res) => {
  const [state, verifier] = (getCookie(req, "oauth") ?? "").split(".");
  res.clearCookie("oauth");
  const { code } = req.query;
  // No code means the user clicked Cancel. A wrong state means we didn't start this login.
  if (typeof code !== "string" || !state || req.query.state !== state) return res.redirect("/?error=login");

  try {
    const userId = findOrCreateUser("github", await finishLogin(code, verifier));
    const sessionId = randomUUID(); // random, so nobody can guess it
    sessions.set(sessionId, userId);
    res.cookie("session", sessionId, cookieOptions);
    res.redirect("/");
  } catch (error) {
    console.error("GitHub login failed:", error.message);
    res.redirect("/?error=login");
  }
});

app.post("/api/logout", (req, res) => {
  sessions.delete(getCookie(req, "session"));
  res.clearCookie("session");
  res.status(204).end();
});

// Who am I, and which shop?
app.get("/api/me", requireLogin, (req, res) => {
  const shop = db.prepare("SELECT name FROM tenants WHERE id = ?").get(req.tenantId);
  res.json({ name: req.user.name, shop: shop.name });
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
