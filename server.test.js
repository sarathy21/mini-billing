import { test } from "node:test";
import assert from "node:assert/strict";

process.env.DB_FILE = ":memory:"; // use a temporary database, not the real one
const { app } = await import("./server.js");

test("saves a good bill and rejects a bad one", async () => {
  const server = app.listen(0);
  await new Promise((done) => server.once("listening", done));
  const url = `http://127.0.0.1:${server.address().port}/api/bills`;
  const save = (bill) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(bill),
    });

  try {
    assert.equal((await save({ customer: "Ravi", amount: 500 })).status, 201);
    assert.equal((await save({ customer: "", amount: 500 })).status, 400);
    assert.equal((await save({ customer: "Ravi", amount: -5 })).status, 400);

    const bills = await (await fetch(url)).json();
    assert.equal(bills.length, 1);
    assert.equal(bills[0].customer, "Ravi");
  } finally {
    server.close();
  }
});
