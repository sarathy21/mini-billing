# Mini Billing

A small billing app built to learn system design, multi-tenancy, OAuth 2.0,
permissions and Facebook Login, one part at a time.

## Run it

Needs Node.js 22.13 or newer.

1. Run `npm install`.
2. Create a GitHub OAuth app at https://github.com/settings/applications/new
   - Homepage URL: `http://localhost:3000`
   - Authorization callback URL: `http://localhost:3000/auth/github/callback`
3. Copy `.env.example` to `.env` and fill in the client ID and client secret.
4. Run `npm start` and open http://localhost:3000.

Run the tests with `npm test`. They use a pretend GitHub, so they need no setup.

## How it works

```
Browser (public/) ->  Backend (server.js)  ->  Database (db.js)
```

1. The user logs in with GitHub. The backend remembers them in a session.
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

## OAuth 2.0 login

```
Browser                    Our backend                 GitHub
   |-- Continue with GitHub -->|                          |
   |<-- go to GitHub ----------|                          |
   |-- log in and allow --------------------------------->|
   |<-- come back with a one-time code -------------------|
   |-- code ------------------>|-- code + our secret ---->|
   |                           |<-- access token ---------|
   |                           |-- who is this user? ---->|
   |<-- session cookie --------|<-- id and name ----------|
```

- **No password:** the user types it only on GitHub's page.
- **`state`:** a random value that proves the answer belongs to a login we started.
- **PKCE:** a stolen code is useless without the matching `code_verifier`.
- **Client secret:** kept in `.env`, which is never pushed to GitHub.
- **Least privilege:** we ask for no scopes, so we see only the public profile.
- **Token:** used once to learn who the user is, then thrown away.

Practice rule: the first person to log in gets Shop A, the second gets Shop B, and
later people get a new shop.

## Progress

- [x] Part 1: System design (frontend, backend, database)
- [x] Part 2: Multi-tenant (each shop sees only its own bills)
- [x] Part 3: OAuth 2.0 login
- [ ] Part 4: Roles and permissions
- [ ] Part 5: Facebook Login
