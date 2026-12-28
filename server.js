// BACKEND: the kitchen. It takes requests, checks them and talks to the database.
import express from "express";
import { db } from "./db.js";

export const app = express();
app.use(express.json()); // lets us read JSON sent by the browser
app.use(express.static("public")); // sends public/index.html to the browser

// Get all bills
app.get("/api/bills", (req, res) => {
  res.json(db.prepare("SELECT * FROM bills ORDER BY id DESC").all());
});

// Save a new bill
app.post("/api/bills", (req, res) => {
  const { customer, amount } = req.body ?? {};

  // Never trust the browser: check the data before saving it
  if (typeof customer !== "string" || !customer.trim()) {
    return res.status(400).json({ error: "Customer name is required" });
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return res.status(400).json({ error: "Amount must be a whole number above 0" });
  }

  // The ? marks keep user input separate from the SQL, which stops SQL injection
  const bill = db
    .prepare("INSERT INTO bills (customer, amount) VALUES (?, ?) RETURNING *")
    .get(customer.trim(), amount);
  res.status(201).json(bill);
});

// Start the server, except when the test file imports this one
if (import.meta.main ?? process.argv[1]?.endsWith("server.js")) {
  app.listen(3000, "127.0.0.1", () => console.log("Open http://localhost:3000"));
}
