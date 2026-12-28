import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

process.env.DB_FILE = ":memory:"; // use a temporary database, not the real one
process.env.GITHUB_CLIENT_ID = "test-id";
process.env.GITHUB_CLIENT_SECRET = "test-secret";
process.env.FACEBOOK_APP_ID = "test-id";
process.env.FACEBOOK_APP_SECRET = "test-secret";
const { app } = await import("./server.js");

// A pretend GitHub and Facebook, so the tests need no internet and no real account.
// The code we send is the user's id: code "11" logs in user 11.
const realFetch = globalThis.fetch;
const challenges = new Map();
globalThis.fetch = async (url, options) => {
  if (url === "https://github.com/login/oauth/access_token") {
    const sent = options.body;
    const hash = createHash("sha256").update(sent.get("code_verifier")).digest("base64url");
    const ok = sent.get("client_secret") === "test-secret" && challenges.get(sent.get("code")) === hash;
    return Response.json(ok ? { access_token: sent.get("code") } : { error: "bad_verification_code" });
  }
  if (url === "https://api.github.com/user") {
    const id = Number(options.headers.Authorization.replace("Bearer ", ""));
    return Response.json({ id, login: `user${id}`, name: null });
  }
  if (String(url).startsWith("https://graph.facebook.com/v26.0/oauth/access_token?")) {
    const sent = new URL(url).searchParams;
    if (sent.get("client_secret") !== "test-secret") return Response.json({ error: {} }, { status: 400 });
    return Response.json({ access_token: sent.get("code") });
  }
  if (url === "https://graph.facebook.com/v26.0/me?fields=id,name") {
    const id = options.headers.Authorization.replace("Bearer ", "");
    return Response.json({ id, name: `Facebook ${id}` });
  }
  return realFetch(url, options);
};

let server;
before(async () => {
  server = app.listen(0);
  await new Promise((done) => server.once("listening", done));
});
after(() => server.close());

function call(path, { cookie = "", body, method = body ? "POST" : "GET" } = {}) {
  return fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method,
    redirect: "manual",
    headers: { "Content-Type": "application/json", cookie },
    body: body && JSON.stringify(body),
  });
}

const cookieFrom = (res, name) =>
  res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(";")[0];

// Step 1 of the login: returns the address of the login page and our cookie
async function start(provider = "github") {
  const res = await call(`/auth/${provider}`);
  const url = new URL(res.headers.get("location"));
  return { url, state: url.searchParams.get("state"), cookie: cookieFrom(res, "oauth") };
}

async function login(id, invite = "", provider = "github") {
  const { url, state, cookie } = await start(provider);
  challenges.set(String(id), url.searchParams.get("code_challenge"));
  const res = await call(`/auth/${provider}/callback?code=${id}&state=${state}`, {
    cookie: [cookie, invite].filter(Boolean).join("; "),
  });
  assert.equal(res.headers.get("location"), "/");
  return cookieFrom(res, "session");
}

const me = async (cookie) => (await call("/api/me", { cookie })).json();

const customers = async (cookie) =>
  (await (await call("/api/bills", { cookie })).json()).map((bill) => bill.customer);

test("nobody sees bills without logging in", async () => {
  assert.equal((await call("/api/bills")).status, 401);
  assert.equal((await call("/api/bills", { cookie: "session=made-up" })).status, 401);
  assert.equal((await call("/api/bills", { body: { customer: "X", amount: 1 } })).status, 401);
});

test("each shop sees only its own bills, even if the browser lies", async () => {
  const shopA = await login(11);
  const shopB = await login(22);

  await call("/api/bills", { cookie: shopA, body: { customer: "Ravi", amount: 500 } });
  // Shop B pretends to be Shop A. The backend must ignore the tenant_id it sends.
  await call("/api/bills", { cookie: shopB, body: { customer: "Meena", amount: 900, tenant_id: 1 } });

  assert.deepEqual(await customers(shopA), ["Ravi"]);
  assert.deepEqual(await customers(shopB), ["Meena"]);
});

test("each shop has its own bill numbers", async () => {
  const save = async (cookie) =>
    (await (await call("/api/bills", { cookie, body: { customer: "Test", amount: 1 } })).json()).bill_no;
  const shopA = await login(11);
  const shopB = await login(22);

  // Each shop already has bill 1 from the test above
  assert.deepEqual([await save(shopA), await save(shopA), await save(shopB)], [2, 3, 2]);
});

test("rejects bad bills", async () => {
  const cookie = await login(11);
  assert.equal((await call("/api/bills", { cookie, body: { customer: "", amount: 500 } })).status, 400);
  assert.equal((await call("/api/bills", { cookie, body: { customer: "Ravi", amount: -5 } })).status, 400);
});

test("logout ends the session", async () => {
  const cookie = await login(11);
  await call("/api/logout", { cookie, body: {} });
  assert.equal((await call("/api/bills", { cookie })).status, 401);
});

test("the same person always gets the same shop, a new person never joins it", async () => {
  assert.equal((await me(await login(11))).shop, "Shop A");
  assert.equal((await me(await login(11))).shop, "Shop A");
  assert.equal((await me(await login(22))).shop, "Shop B");
  assert.equal((await me(await login(33))).shop, "user33's shop");
});

test("our secret is never sent to the browser", async () => {
  const { url } = await start();
  assert.equal(url.host, "github.com");
  assert.ok(!url.href.includes("test-secret"));
});

test("a login that fails gives no session", async () => {
  const { url, state, cookie } = await start();
  challenges.set("11", url.searchParams.get("code_challenge"));
  const other = await start(); // a login from another browser

  const attempts = {
    "wrong state": [`?code=11&state=wrong`, cookie],
    "no cookie": [`?code=11&state=${state}`, ""],
    "empty state": [`?code=11&state=`, ""],
    "user cancelled": [`?error=access_denied&state=${state}`, cookie],
    "stolen code": [`?code=11&state=${other.state}`, other.cookie],
  };
  for (const [name, [query, cookies]] of Object.entries(attempts)) {
    const res = await call(`/auth/github/callback${query}`, { cookie: cookies });
    assert.equal(res.headers.get("location"), "/?message=login", name);
    assert.equal(cookieFrom(res, "session"), undefined, name);
  }
});

// The owner makes a link, and we open it like the new cashier would
async function openInvite(ownerCookie) {
  const { path } = await (await call("/api/invites", { cookie: ownerCookie, body: {} })).json();
  return { path, cookie: cookieFrom(await call(path), "invite") };
}

test("a cashier can create bills, but not delete them or invite people", async () => {
  const owner = await login(11);
  const cashier = await login(44, (await openInvite(owner)).cookie);
  const { shop, role } = await me(cashier);
  assert.deepEqual({ shop, role }, { shop: "Shop A", role: "cashier" });

  const res = await call("/api/bills", { cookie: cashier, body: { customer: "Kumar", amount: 50 } });
  assert.equal(res.status, 201);
  const path = `/api/bills/${(await res.json()).bill_no}`;

  // Calling the backend directly, without any button
  assert.equal((await call(path, { cookie: cashier, method: "DELETE" })).status, 403);
  assert.equal((await call("/api/invites", { cookie: cashier, body: {} })).status, 403);
  assert.equal((await call(path, { method: "DELETE" })).status, 401);
  assert.ok((await customers(owner)).includes("Kumar"));

  assert.equal((await call(path, { cookie: owner, method: "DELETE" })).status, 204);
  assert.ok(!(await customers(owner)).includes("Kumar"));
});

test("an owner can't delete another shop's bill", async () => {
  const shopA = await login(11);
  const shopB = await login(22);
  const save = async () =>
    (await (await call("/api/bills", { cookie: shopA, body: { customer: "Only A", amount: 5 } })).json()).bill_no;

  const billNo = await save();
  assert.equal((await call(`/api/bills/${billNo}`, { cookie: shopB, method: "DELETE" })).status, 404);
  assert.ok((await customers(shopA)).includes("Only A"));

  // The number of a deleted bill is never used again
  await call(`/api/bills/${billNo}`, { cookie: shopA, method: "DELETE" });
  assert.equal(await save(), billNo + 1);
});

test("an invite works once and never moves an existing user", async () => {
  const owner = await login(11);
  const { path, cookie } = await openInvite(owner);

  assert.equal((await me(await login(22, cookie))).shop, "Shop B"); // already has a shop
  assert.equal((await me(await login(55, cookie))).shop, "Shop A");

  // Second use: the link is dead, and the saved cookie gives no login either
  assert.equal((await call(path)).headers.get("location"), "/?message=invite");
  const { url, state, cookie: oauth } = await start();
  challenges.set("66", url.searchParams.get("code_challenge"));
  const res = await call(`/auth/github/callback?code=66&state=${state}`, { cookie: `${oauth}; ${cookie}` });
  assert.equal(res.headers.get("location"), "/?message=invite");
  assert.equal(cookieFrom(res, "session"), undefined);
});

test("Facebook login works, and is never mixed up with GitHub", async () => {
  const { url, state, cookie } = await start("facebook");
  assert.equal(url.host, "www.facebook.com");
  assert.equal(url.searchParams.get("scope"), "public_profile");
  assert.ok(!url.href.includes("test-secret"));

  // The same id number on Facebook is a different person from GitHub user 11
  const facebookUser = await me(await login(11, "", "facebook"));
  assert.equal(facebookUser.name, "Facebook 11");
  assert.notEqual(facebookUser.shop, "Shop A");

  // A Facebook user can also join as a cashier
  const { cookie: invite } = await openInvite(await login(11));
  const cashier = await me(await login(77, invite, "facebook"));
  assert.deepEqual([cashier.shop, cashier.role], ["Shop A", "cashier"]);

  // A login started with Facebook can't be finished on the GitHub address
  const res = await call(`/auth/github/callback?code=11&state=${state}`, { cookie });
  assert.equal(res.headers.get("location"), "/?message=login");

  assert.equal((await call("/auth/unknown")).status, 404);
  assert.equal((await call("/auth/constructor")).status, 404);
});
