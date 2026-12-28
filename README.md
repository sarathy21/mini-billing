# Mini Billing

A small billing app built to learn system design, multi-tenancy, OAuth 2.0,
permissions and Facebook Login, one part at a time.

## Run it

Needs Node.js 22.13 or newer.

```
npm install
npm start
```

Open http://localhost:3000. Run the test with `npm test`.

## How it works

```
Browser (public/) ->  Backend (server.js)  ->  Database (db.js)
```

1. The user chooses a shop. The backend remembers it in a session.
2. The user fills in the form and clicks **Save bill**.
3. The browser sends the bill to the backend.
4. The backend checks it and saves it with that shop's `tenant_id`.
5. The browser asks for the list again. The backend returns only that shop's bills.

## Multi-tenant

Two shops (tenants) share one app and one database. Every bill has a `tenant_id`
that says which shop owns it.

- **Always filter:** every bill query uses `tenant_id`.
- **Never trust the browser:** the shop comes from the session on the backend.
  If the browser sends its own `tenant_id`, it is ignored. `server.test.js` proves this.

- **Own bill numbers:** each shop counts its bills 1, 2, 3 using `bill_no`.

The shop login has no password yet. It is only for practice, so the app runs on
your own computer until real login is added.

## Progress

- [x] Part 1: System design (frontend, backend, database)
- [x] Part 2: Multi-tenant (each shop sees only its own bills)
- [ ] Part 3: OAuth 2.0 login
- [ ] Part 4: Roles and permissions
- [ ] Part 5: Facebook Login
