// OAUTH 2.0: "Continue with GitHub". We never see the user's GitHub password.
import { createHash, randomBytes } from "node:crypto";

const REDIRECT_URI = "http://localhost:3000/auth/github/callback";
const random = () => randomBytes(32).toString("base64url");
const sha256 = (text) => createHash("sha256").update(text).digest("base64url");

export const isConfigured = () => Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);

// Step 1: build the link to GitHub's own login page
export function startLogin() {
  const state = random(); // proves the answer belongs to a login WE started
  const verifier = random(); // proves that whoever uses the code also started the login (PKCE)
  const url = new URL("https://github.com/login/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: process.env.GITHUB_CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    state,
    code_challenge: sha256(verifier),
    code_challenge_method: "S256",
    prompt: "select_account", // let the user pick which GitHub account to use
    // No "scope": we ask for nothing beyond the public profile (least privilege)
  });
  return { url: url.href, state, verifier };
}

async function getJson(url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return res.json();
}

// Step 2: swap the one-time code for an access token, then ask GitHub who the user is
export async function finishLogin(code, verifier) {
  const token = await getJson("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({
      client_id: process.env.GITHUB_CLIENT_ID,
      client_secret: process.env.GITHUB_CLIENT_SECRET, // stays on the backend, never in the browser
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
    }),
  });
  if (!token.access_token) throw new Error(`GitHub refused the code: ${token.error}`);

  const profile = await getJson("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${token.access_token}`, "User-Agent": "mini-billing" },
  });
  if (!profile.id) throw new Error("GitHub sent no user id");
  // We only needed the token to learn who this is, so we don't store it
  return { id: String(profile.id), name: profile.name || profile.login };
}
