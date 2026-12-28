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

1. The user fills in the form and clicks **Save bill**.
2. The browser sends the bill to the backend.
3. The backend checks it and saves it in the database.
4. The browser asks for the list again and shows it.

## Progress

- [x] Part 1: System design (frontend, backend, database)
- [ ] Part 2: Multi-tenant (each shop sees only its own bills)
- [ ] Part 3: OAuth 2.0 login
- [ ] Part 4: Roles and permissions
- [ ] Part 5: Facebook Login
