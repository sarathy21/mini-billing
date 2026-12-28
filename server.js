// BACKEND: the kitchen. It takes requests, checks them and talks to the database.
import { randomUUID } from "node:crypto";
import express from "express";
import { db } from "./db.js";
import { can } from "./permissions.js";
import { finishLogin, isConfigured, isProvider, startLogin } from "./oauth.js";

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

// Authorization: the user must be logged in AND their role must allow this action
const allow = (permission) => [
  requireLogin,
  (req, res, next) => {
    if (can(req.user.role, permission)) return next();
    res.status(403).json({ error: "Your role is not allowed to do this" });
  },
];

// Find this person, or add them if it is their first login
function findOrCreateUser(provider, { id, name }, inviteToken) {
  const user = db.prepare("SELECT id FROM users WHERE provider = ? AND provider_id = ?").get(provider, id);
  if (user) return user.id; // an invite never moves someone who already has a shop

  const add = (tenantId, role) =>
    db
      .prepare("INSERT INTO users (provider, provider_id, name, tenant_id, role) VALUES (?, ?, ?, ?, ?) RETURNING id")
      .get(provider, id, name, tenantId, role).id;

  if (inviteToken) {
    // Deleting the invite while reading it means it works only once
    const invite = db
      .prepare("DELETE FROM invites WHERE token = ? AND expires_at > ? RETURNING tenant_id")
      .get(inviteToken, Date.now());
    return invite ? add(invite.tenant_id, "cashier") : null;
  }

  // PRACTICE RULE: a new person without an invite owns the first shop without users
  // (Shop A, then Shop B), or a new shop. So nobody can join someone else's shop.
  const shop =
    db.prepare("SELECT id FROM tenants WHERE id NOT IN (SELECT tenant_id FROM users) ORDER BY id").get() ??
    db.prepare("INSERT INTO tenants (name) VALUES (?) RETURNING id").get(`${name}'s shop`);
  return add(shop.id, "owner");
}

// The owner makes a one-time link for a new cashier
app.post("/api/invites", allow("staff:invite"), (req, res) => {
  const token = randomUUID();
  const oneDay = 24 * 60 * 60 * 1000;
  db.prepare("INSERT INTO invites (token, tenant_id, expires_at) VALUES (?, ?, ?)").run(token, req.tenantId, Date.now() + oneDay);
  res.status(201).json({ path: `/invite/${token}` });
});

// The new cashier opens the link: remember the invite, then let them log in
app.get("/invite/:token", (req, res) => {
  const invite = db.prepare("SELECT 1 FROM invites WHERE token = ? AND expires_at > ?").get(req.params.token, Date.now());
  if (!invite) return res.redirect("/?message=invite");
  res.cookie("invite", req.params.token, { ...cookieOptions, maxAge: 10 * 60 * 1000 });
  res.redirect("/?message=welcome");
});

// OAuth step 1: send the user to GitHub or Facebook
app.get("/auth/:provider", (req, res, next) => {
  const { provider } = req.params;
  if (!isProvider(provider)) return next(); // not ours, so a normal 404
  if (!isConfigured(provider)) return res.redirect("/?message=setup");
  const { url, state, verifier } = startLogin(provider);
  // Remember this login in this browser for 10 minutes
  res.cookie("oauth", `${provider}.${state}.${verifier}`, { ...cookieOptions, maxAge: 10 * 60 * 1000 });
  res.redirect(url);
});

// OAuth step 2: they send the user back here with a one-time code
app.get("/auth/:provider/callback", async (req, res) => {
  const [provider, state, verifier] = (getCookie(req, "oauth") ?? "").split(".");
  res.clearCookie("oauth");
  const { code } = req.query;
  // No code means the user clicked Cancel. A wrong state or provider means we didn't start this login.
  if (typeof code !== "string" || !state || req.query.state !== state || req.params.provider !== provider) {
    return res.redirect("/?message=login");
  }

  try {
    const person = await finishLogin(provider, code, verifier);
    const userId = findOrCreateUser(provider, person, getCookie(req, "invite"));
    res.clearCookie("invite");
    if (!userId) return res.redirect("/?message=invite");

    const sessionId = randomUUID(); // random, so nobody can guess it
    sessions.set(sessionId, userId);
    res.cookie("session", sessionId, cookieOptions);
    res.redirect("/");
  } catch (error) {
    console.error("Login failed:", error.message);
    res.redirect("/?message=login");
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
  const { name, role } = req.user;
  // The page uses these two only to hide buttons. The real check is allow() on each route.
  res.json({ name, role, shop: shop.name, canDelete: can(role, "bill:delete"), canInvite: can(role, "staff:invite") });
});

// Get the bills of this shop only
app.get("/api/bills", allow("bill:read"), (req, res) => {
  res.json(
    db
      .prepare("SELECT bill_no, customer, amount FROM bills WHERE tenant_id = ? AND deleted = 0 ORDER BY bill_no DESC")
      .all(req.tenantId),
  );
});

// Save a new bill for this shop
app.post("/api/bills", allow("bill:create"), (req, res) => {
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

// Delete a bill of this shop. The row stays in the database, so its number is never used again.
app.delete("/api/bills/:billNo", allow("bill:delete"), (req, res) => {
  const { changes } = db
    .prepare("UPDATE bills SET deleted = 1 WHERE tenant_id = ? AND bill_no = ? AND deleted = 0")
    .run(req.tenantId, req.params.billNo);
  if (!changes) return res.status(404).json({ error: "Bill not found" });
  res.status(204).end();
});

// Start the server, except when the test file imports this one
if (import.meta.main ?? process.argv[1]?.endsWith("server.js")) {
  app.listen(3000, "127.0.0.1", () => console.log("Open http://localhost:3000"));
}
