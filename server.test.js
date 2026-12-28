import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

process.env.DB_FILE = ":memory:"; // use a temporary database, not the real one
process.env.GITHUB_CLIENT_ID = "test-id";
process.env.GITHUB_CLIENT_SECRET = "test-secret";
const { app } = await import("./server.js");

// A pretend GitHub, so the tests need no internet and no real account.
// The code we send is the user's id: code "11" logs in GitHub user 11.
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
  return realFetch(url, options);
};

let server;
before(async () => {
  server = app.listen(0);
  await new Promise((done) => server.once("listening", done));
});
after(() => server.close());

function call(path, { cookie = "", body } = {}) {
  return fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: body ? "POST" : "GET",
    redirect: "manual",
    headers: { "Content-Type": "application/json", cookie },
    body: body && JSON.stringify(body),
  });
}

const cookieFrom = (res, name) =>
  res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(";")[0];

// Step 1 of the login: returns the address of GitHub's page and our cookie
async function start() {
  const res = await call("/auth/github");
  const url = new URL(res.headers.get("location"));
  return { url, state: url.searchParams.get("state"), cookie: cookieFrom(res, "oauth") };
}

async function login(githubId) {
  const { url, state, cookie } = await start();
  challenges.set(String(githubId), url.searchParams.get("code_challenge"));
  const res = await call(`/auth/github/callback?code=${githubId}&state=${state}`, { cookie });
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
  assert.deepEqual(await me(await login(11)), { name: "user11", shop: "Shop A" });
  assert.deepEqual(await me(await login(11)), { name: "user11", shop: "Shop A" });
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
    assert.equal(res.headers.get("location"), "/?error=login", name);
    assert.equal(cookieFrom(res, "session"), undefined, name);
  }
});
