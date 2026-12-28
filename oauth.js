// OAUTH 2.0: "Continue with GitHub" and "Continue with Facebook".
// The steps are the same for both. Only the addresses and small details differ.
import { createHash, randomBytes } from "node:crypto";

const env = process.env;
const random = () => randomBytes(32).toString("base64url");
const sha256 = (text) => createHash("sha256").update(text).digest("base64url");
const redirectUri = (name) => `http://localhost:3000/auth/${name}/callback`;

async function getJson(url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

const providers = {
  github: {
    clientId: env.GITHUB_CLIENT_ID,
    secret: env.GITHUB_CLIENT_SECRET,
    loginPage: "https://github.com/login/oauth/authorize",
    loginOptions: (verifier) => ({
      code_challenge: sha256(verifier), // proves that whoever uses the code also started the login (PKCE)
      code_challenge_method: "S256",
      prompt: "select_account", // let the user pick which GitHub account to use
      // No "scope": we ask for nothing beyond the public profile (least privilege)
    }),
    getToken: (params, verifier) =>
      getJson("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams({ ...params, code_verifier: verifier }),
      }),
    profileUrl: "https://api.github.com/user",
  },

  facebook: {
    clientId: env.FACEBOOK_APP_ID,
    secret: env.FACEBOOK_APP_SECRET,
    loginPage: "https://www.facebook.com/v26.0/dialog/oauth",
    // Only the basic profile (id, name, photo). We don't ask for email or Pages.
    loginOptions: () => ({ scope: "public_profile" }),
    // Facebook's guide uses GET here. It is a server-to-server call, so the browser never sees it.
    getToken: (params) =>
      getJson(`https://graph.facebook.com/v26.0/oauth/access_token?${new URLSearchParams(params)}`),
    profileUrl: "https://graph.facebook.com/v26.0/me?fields=id,name",
  },
};

export const isProvider = (name) => Object.hasOwn(providers, name);
export const isConfigured = (name) => Boolean(providers[name].clientId && providers[name].secret);

// Step 1: build the link to the provider's own login page
export function startLogin(name) {
  const { clientId, loginPage, loginOptions } = providers[name];
  const state = random(); // proves the answer belongs to a login WE started
  const verifier = random();
  const url = new URL(loginPage);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(name),
    state,
    ...loginOptions(verifier),
  });
  return { url: url.href, state, verifier };
}

// Step 2: swap the one-time code for an access token, then ask who the user is
export async function finishLogin(name, code, verifier) {
  const { clientId, secret, getToken, profileUrl } = providers[name];
  const token = await getToken(
    {
      client_id: clientId,
      client_secret: secret, // stays on the backend, never in the browser
      code,
      redirect_uri: redirectUri(name),
    },
    verifier,
  );
  if (!token.access_token) throw new Error(`${name} refused the code: ${token.error}`);

  const profile = await getJson(profileUrl, {
    headers: { Authorization: `Bearer ${token.access_token}`, "User-Agent": "mini-billing" },
  });
  if (!profile.id) throw new Error(`${name} sent no user id`);
  // We only needed the token to learn who this is, so we don't store it
  return { id: String(profile.id), name: profile.name || profile.login };
}
