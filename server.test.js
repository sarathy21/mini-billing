import { after, before, test } from "node:test";
import assert from "node:assert/strict";

process.env.DB_FILE = ":memory:"; // use a temporary database, not the real one
const { app } = await import("./server.js");

let server;
before(async () => {
  server = app.listen(0);
  await new Promise((done) => server.once("listening", done));
});
after(() => server.close());

function call(path, { cookie = "", body } = {}) {
  return fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", cookie },
    body: body && JSON.stringify(body),
  });
}

async function login(shopId) {
  const res = await call("/api/login", { body: { shopId } });
  assert.equal(res.status, 204);
  return res.headers.get("set-cookie").split(";")[0];
}

const customers = async (cookie) =>
  (await (await call("/api/bills", { cookie })).json()).map((bill) => bill.customer);

test("nobody sees bills without logging in", async () => {
  assert.equal((await call("/api/bills")).status, 401);
  assert.equal((await call("/api/bills", { cookie: "session=made-up" })).status, 401);
  assert.equal((await call("/api/bills", { body: { customer: "X", amount: 1 } })).status, 401);
  assert.equal((await call("/api/login", { body: { shopId: 99 } })).status, 400);
});

test("each shop sees only its own bills, even if the browser lies", async () => {
  const shopA = await login(1);
  const shopB = await login(2);

  await call("/api/bills", { cookie: shopA, body: { customer: "Ravi", amount: 500 } });
  // Shop B pretends to be Shop A. The backend must ignore the tenant_id it sends.
  await call("/api/bills", { cookie: shopB, body: { customer: "Meena", amount: 900, tenant_id: 1 } });

  assert.deepEqual(await customers(shopA), ["Ravi"]);
  assert.deepEqual(await customers(shopB), ["Meena"]);
});

test("each shop has its own bill numbers", async () => {
  const save = async (cookie) =>
    (await (await call("/api/bills", { cookie, body: { customer: "Test", amount: 1 } })).json()).bill_no;
  const shopA = await login(1);
  const shopB = await login(2);

  // Each shop already has bill 1 from the test above
  assert.deepEqual([await save(shopA), await save(shopA), await save(shopB)], [2, 3, 2]);
});

test("rejects bad bills", async () => {
  const cookie = await login(1);
  assert.equal((await call("/api/bills", { cookie, body: { customer: "", amount: 500 } })).status, 400);
  assert.equal((await call("/api/bills", { cookie, body: { customer: "Ravi", amount: -5 } })).status, 400);
});

test("logout ends the session", async () => {
  const cookie = await login(1);
  await call("/api/logout", { cookie, body: {} });
  assert.equal((await call("/api/bills", { cookie })).status, 401);
});
