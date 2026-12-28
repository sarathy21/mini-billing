# Mini Billing

A small billing app where many shops can use the same app, but each shop sees only its own bills.

I built it to learn five topics by doing them: system design, multi-tenant architecture,
OAuth 2.0, permissions, and Facebook Login.

## What the app can do

- Log in with GitHub or Facebook. The app never sees your password.
- Create bills and see the total.
- Keep each shop's bills separate, with its own bill numbers (1, 2, 3...).
- Give people a role: **Owner** or **Cashier**.
- Let the owner delete bills and invite cashiers with a one-time link.

## Tools used

| Tool | Used for |
|---|---|
| HTML, CSS, JavaScript | The page the user sees |
| Node.js and Express | The backend |
| SQLite (built into Node.js) | The database |

## Project files

| File | What it does |
|---|---|
| `public/index.html` | The page: login, form and list of bills |
| `public/style.css` | Colours and layout |
| `server.js` | The backend: receives requests, checks them and answers |
| `db.js` | The database: creates the tables and upgrades older ones |
| `oauth.js` | Login with GitHub and Facebook |
| `permissions.js` | What each role is allowed to do |
| `server.test.js` | 12 automatic tests |
| `.env.example` | Shows which keys you need, without real values |

## How to run it

You need Node.js 22.13 or newer.

1. Download the code and install:
   ```
   git clone https://github.com/sarathy21/mini-billing.git
   cd mini-billing
   npm install
   ```
2. Copy `.env.example` to a new file called `.env`.
3. Set up at least one login:

   **GitHub:** create an app at https://github.com/settings/applications/new
   - Homepage URL: `http://localhost:3000`
   - Authorization callback URL: `http://localhost:3000/auth/github/callback`
   - Put the client ID and client secret in `.env`

   **Facebook:** create an app at https://developers.facebook.com/apps/creation/
   - Use case: **Authenticate and request data from users with Facebook Login**
   - Keep it in development mode, which allows `http://localhost`
   - Put the App ID and App secret in `.env`
4. Start the app with `npm start` and open http://localhost:3000

Never share the `.env` file. Git ignores it, so it is not pushed to GitHub.

## What we did, step by step

### Part 1: System design

**In simple words:** planning the parts of an app and how they work together.
Think of a restaurant.

```
Frontend (dining table)  ->  Backend (kitchen)  ->  Database (store room)
      public/                   server.js                 db.js
```

What happens when you save a bill:

1. You fill in the form and click **Save bill**.
2. The page sends the bill to the backend.
3. The backend checks it. An empty name or a wrong amount is refused.
4. The database stores it in the file `billing.db`, so it is still there after a restart.
5. The page asks for the list again and shows the new bill.

### Part 2: Multi-tenant

**In simple words:** many shops share one app, like families in one apartment building.
Each has its own key. Each shop is called a **tenant**.

Every bill has a `tenant_id`, which says which shop owns it:

| tenant_id | bill_no | customer | amount |
|---|---|---|---|
| 1 (Shop A) | 1 | Ravi | 500 |
| 2 (Shop B) | 1 | Meena | 900 |
| 1 (Shop A) | 2 | Kumar | 250 |

Two rules keep the shops separate:

- **Always filter.** Every bill query has `WHERE tenant_id = ?`.
- **Never trust the browser.** The backend finds the shop from the logged-in user.
  If the browser sends another shop's id, it is ignored.

**A bug we fixed:** at first, both shops shared one running bill number, so Shop B's first bill
was not number 1. Now each shop has its own `bill_no`.

### Part 3: OAuth 2.0 login

**In simple words:** like a hotel key card. You show your ID at reception and get a card that
opens only your room. The app gets a limited card, called an **access token**, and never your password.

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

How it is kept safe:

- **Code first, token later:** the code passes through the browser, but it is useless without
  our secret, which stays on the backend.
- **`state`:** a random value that proves the login was started by us.
- **PKCE (GitHub only):** an extra check that the person who started the login is the one finishing it.
- **Token not saved:** we use it once to learn who the user is.
- **Session:** after login, the browser gets a random ticket. The backend remembers whose ticket it is.

### Part 4: Roles and permissions

**In simple words:** login answers "who are you?" (authentication). Permissions answer
"what are you allowed to do?" (authorization).

| Action | Cashier | Owner |
|---|---|---|
| See bills | Yes | Yes |
| Create a bill | Yes | Yes |
| Delete a bill | No | Yes |
| Invite a cashier | No | Yes |

The backend checks every bill request in this order:

| Check | If it fails |
|---|---|
| 1. Is the user logged in? | `401` |
| 2. Does their role allow this? | `403` |
| 3. Does the bill belong to their shop? | `404` |

- **Hiding a button is not security.** The Delete button is hidden from cashiers, but the backend
  also refuses if they call it directly. A test proves this.
- **Invites:** a link works once, for 24 hours, and only for a new user.
- **Deleted bills** are hidden, not erased, so a bill number is never used twice.

### Part 5: Facebook Login

**In simple words:** the same OAuth steps, but Facebook is the reception desk.
So it is only one more entry in `oauth.js`.

- **What we ask for:** only `public_profile` (id, name and photo). This is **least privilege**:
  ask only for what you need.
- **Benefits:** quick sign-up and no new password. With more permissions, an app could also work
  with a user's Pages or ads. Those need Meta's App Review before the public can use them.
- **Development mode:** only people with a role on the Facebook app can log in.

## Who gets which shop?

This is a simple rule for practice:

- The first person to log in owns **Shop A**, and the second owns **Shop B**.
- After that, each new person gets a new shop.
- A new person who opens an invite link first joins that shop as a **cashier**.
- The same person on GitHub and on Facebook counts as two users.

## Try it yourself

1. Log in with GitHub in a normal window and add a bill.
2. Log in with Facebook in an Incognito window. You are in another shop and can't see that bill.
3. Delete a bill, then add a new one. The old number is not used again.

## Tests

Run `npm test`. The tests use a pretend GitHub and Facebook, so they need no keys. They check that:

- nobody sees bills without logging in
- one shop can't see or delete another shop's bills
- a cashier can't delete bills or invite people
- a failed or fake login gives no access
- an invite link works only once

## What it doesn't do yet

- It runs only on your own computer. Going online needs HTTPS and secure cookies.
- Restarting the app logs everyone out, because sessions are kept in memory.
- An owner can't remove a cashier or change a role.
- Facebook is used only for login, not for posting to Pages.
