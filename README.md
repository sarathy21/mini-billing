# Mini Billing

A small billing app built to learn system design, multi-tenancy, OAuth 2.0,
permissions and Facebook Login, one part at a time.

## Run it

Needs Node.js 22.13 or newer.

1. Run `npm install`.
2. Create a GitHub OAuth app at https://github.com/settings/applications/new
   - Homepage URL: `http://localhost:3000`
   - Authorization callback URL: `http://localhost:3000/auth/github/callback`
3. Create a Facebook app at https://developers.facebook.com/apps/creation/
   - Use case: **Authenticate and request data from users with Facebook Login**
   - Leave it in development mode, which allows `http://localhost`
4. Copy `.env.example` to `.env` and fill in the IDs and secrets from steps 2 and 3.
   If you leave one provider empty, the other still works.
5. Run `npm start` and open http://localhost:3000.

Run the tests with `npm test`. They use a pretend GitHub and Facebook, so they need no setup.

## What I learned, and where it is

| Topic | Where to look |
|---|---|
| System design | `public/` (frontend), `server.js` (backend), `db.js` (database) |
| Multi-tenant | `tenant_id` in `db.js` and in every bill query in `server.js` |
| OAuth 2.0 | `oauth.js`, and the `/auth/...` routes in `server.js` |
| Permissions | `permissions.js`, and `allow()` in `server.js` |
| Facebook Login | the `facebook` part of `oauth.js` |

## How it works

```
Browser (public/) ->  Backend (server.js)  ->  Database (db.js)
```

1. The user logs in with GitHub or Facebook. The backend remembers them in a session.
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
Browser                    Our backend            GitHub / Facebook
   |-- Continue with ... ----->|                          |
   |<-- go to their page ------|                          |
   |-- log in and allow --------------------------------->|
   |<-- come back with a one-time code -------------------|
   |-- code ------------------>|-- code + our secret ---->|
   |                           |<-- access token ---------|
   |                           |-- who is this user? ---->|
   |<-- session cookie --------|<-- id and name ----------|
```

- **No password:** the user types it only on GitHub's or Facebook's page.
- **`state`:** a random value that proves the answer belongs to a login we started.
- **PKCE (GitHub):** a stolen code is useless without the matching `code_verifier`.
- **Client secret:** kept in `.env`, which is never pushed to GitHub.
- **Least privilege:** we ask only for the public profile, not email or Pages.
- **Token:** used once to learn who the user is, then thrown away.

### Facebook Login

Facebook uses the same steps, so it is only one more entry in `oauth.js`.

- **Benefits:** quick sign-up, no new password, and with more permissions an app can
  work with a user's Pages or ads.
- **Permission used here:** only `public_profile`. Bigger permissions need Meta's App Review
  before the public can use them.
- **Development mode:** only people with a role on the Facebook app can log in.
- **Separate users:** the same person on GitHub and on Facebook counts as two users here.

Practice rule: the first person to log in owns Shop A, the second owns Shop B, and
later people own a new shop.

## Roles and permissions

| Action | Permission | Cashier | Owner |
|---|---|---|---|
| See bills | `bill:read` | Yes | Yes |
| Create a bill | `bill:create` | Yes | Yes |
| Delete a bill | `bill:delete` | No | Yes |
| Invite a cashier | `staff:invite` | No | Yes |

Every request passes three checks on the backend:

1. Is the user logged in? If not: `401`.
2. Does their role allow it? If not: `403`.
3. Does the bill belong to their shop? If not: `404`.

- **The backend decides:** the page hides buttons, but that is not security.
  `server.test.js` proves that a cashier can't delete a bill by calling the backend directly.
- **One place for the rules:** `permissions.js`.
- **Joining a shop:** the owner creates an invite link. It works once, for 24 hours.
- **Deleted bills:** they are hidden, not erased, so a bill number is never used twice.

## Progress

- [x] Part 1: System design (frontend, backend, database)
- [x] Part 2: Multi-tenant (each shop sees only its own bills)
- [x] Part 3: OAuth 2.0 login
- [x] Part 4: Roles and permissions
- [x] Part 5: Facebook Login
