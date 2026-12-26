/**
 * Munjiz Google OAuth Refresh Token Backend (Cloudflare Worker)
 *
 * Stateless, zero-database backend that keeps GOOGLE_CLIENT_SECRET and raw
 * Google refresh_tokens strictly on the server:
 *   - POST /auth/exchange  { code }           -> { access_token, expires_in, session_token }
 *   - POST /auth/refresh   { session_token }  -> { access_token, expires_in, session_token? }
 *   - POST /auth/revoke    { session_token }  -> { ok: true }
 *   - GET  /health                            -> { ok: true }
 *
 * Required Secrets / Environment Variables:
 *   - GOOGLE_CLIENT_ID     : Your Google OAuth 2.0 Web Client ID
 *   - GOOGLE_CLIENT_SECRET : Your Google OAuth 2.0 Web Client Secret
 *   - TOKEN_KEY            : Long random secret string (e.g. 32+ chars) used to derive AES-256-GCM key
 *   - ALLOWED_ORIGINS      : Comma-separated allowed site origins
 *                            (e.g. "https://medicalstruden100aas.github.io,https://your-site.netlify.app")
 */

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64uEncode(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64uDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getAesKey(secret) {
  if (!secret || secret.length < 16) {
    throw new Error("TOKEN_KEY is missing or too short (minimum 16 characters)");
  }
  const hash = await crypto.subtle.digest("SHA-256", enc.encode(secret));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function sealRefreshToken(refreshToken, secret) {
  const key = await getAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = enc.encode(JSON.stringify({ rt: refreshToken, iat: Date.now() }));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, payload));
  return "v1." + b64uEncode(iv) + "." + b64uEncode(cipher);
}

async function openRefreshToken(sessionToken, secret) {
  if (typeof sessionToken !== "string" || !sessionToken.startsWith("v1.")) {
    throw new Error("invalid_session");
  }
  const parts = sessionToken.split(".");
  if (parts.length !== 3) throw new Error("invalid_session");
  const key = await getAesKey(secret);
  const iv = b64uDecode(parts[1]);
  const cipher = b64uDecode(parts[2]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  const data = JSON.parse(dec.decode(plain));
  if (!data || typeof data.rt !== "string" || !data.rt) {
    throw new Error("invalid_session");
  }
  return data.rt;
}

function getCorsOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  if (!origin) return "";
  const raw = (env.ALLOWED_ORIGINS || "").trim();
  if (!raw) return "";
  const allowed = raw.split(",").map(s => s.trim().replace(/\/+$/, "")).filter(Boolean);
  return allowed.includes(origin) ? origin : "";
}

function corsHeaders(allowedOrigin) {
  const h = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin",
  };
  if (allowedOrigin) {
    h["Access-Control-Allow-Origin"] = allowedOrigin;
    h["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type";
    h["Access-Control-Max-Age"] = "86400";
  }
  return h;
}

function jsonResp(body, status, allowedOrigin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders(allowedOrigin),
    },
  });
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

function ensureConfig(env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.TOKEN_KEY) {
    return "server_not_configured";
  }
  return "";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowedOrigin = getCorsOrigin(request, env);

    if (request.method === "OPTIONS") {
      if (origin && !allowedOrigin) {
        return jsonResp({ error: "origin_not_allowed" }, 403, "");
      }
      return new Response(null, { status: 204, headers: corsHeaders(allowedOrigin) });
    }

    if (url.pathname === "/health" && request.method === "GET") {
      return jsonResp({ ok: true, configured: !ensureConfig(env) }, 200, allowedOrigin);
    }

    if (origin && !allowedOrigin) {
      return jsonResp({ error: "origin_not_allowed" }, 403, "");
    }

    const cfgErr = ensureConfig(env);
    if (cfgErr) {
      return jsonResp({ error: cfgErr }, 500, allowedOrigin);
    }

    try {
      const clientId = String(env.GOOGLE_CLIENT_ID || "").trim();
      const clientSecret = String(env.GOOGLE_CLIENT_SECRET || "").trim();
      const tokenKey = String(env.TOKEN_KEY || "").trim();

      // 1) Exchange one-time Google authorization code for access_token + encrypted session_token
      if (url.pathname === "/auth/exchange" && request.method === "POST") {
        const { code } = await readJson(request);
        if (typeof code !== "string" || !code.trim()) {
          return jsonResp({ error: "missing_code" }, 400, allowedOrigin);
        }

        const body = new URLSearchParams({
          code: code.trim(),
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: "postmessage",
          grant_type: "authorization_code",
        });

        const r = await fetch(GOOGLE_TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
        });
        const data = await r.json().catch(() => ({}));

        if (!r.ok || !data.access_token) {
          return jsonResp(
            { error: data.error || "exchange_failed", error_description: data.error_description || "" },
            r.status === 400 ? 400 : 502,
            allowedOrigin
          );
        }

        const resp = {
          access_token: data.access_token,
          expires_in: Number(data.expires_in) || 3500,
        };
        if (data.refresh_token) {
          resp.session_token = await sealRefreshToken(data.refresh_token, tokenKey);
        }
        return jsonResp(resp, 200, allowedOrigin);
      }

      // 2) Silently mint a fresh access_token using the encrypted session_token
      if (url.pathname === "/auth/refresh" && request.method === "POST") {
        const { session_token } = await readJson(request);
        let refreshToken;
        try {
          refreshToken = await openRefreshToken(session_token, tokenKey);
        } catch {
          return jsonResp({ error: "invalid_grant" }, 401, allowedOrigin);
        }

        const body = new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        });

        const r = await fetch(GOOGLE_TOKEN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
        });
        const data = await r.json().catch(() => ({}));

        if (!r.ok || !data.access_token) {
          const err = data.error || "refresh_failed";
          return jsonResp({ error: err }, err === "invalid_grant" ? 401 : 502, allowedOrigin);
        }

        const resp = {
          access_token: data.access_token,
          expires_in: Number(data.expires_in) || 3500,
        };
        if (data.refresh_token) {
          resp.session_token = await sealRefreshToken(data.refresh_token, tokenKey);
        }
        return jsonResp(resp, 200, allowedOrigin);
      }

      // 3) Revoke the stored refresh_token on logout
      if (url.pathname === "/auth/revoke" && request.method === "POST") {
        const { session_token } = await readJson(request);
        if (session_token) {
          try {
            const refreshToken = await openRefreshToken(session_token, tokenKey);
            await fetch(GOOGLE_REVOKE_URL, {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({ token: refreshToken }),
            });
          } catch {
            // Ignore invalid/already-revoked tokens on logout
          }
        }
        return jsonResp({ ok: true }, 200, allowedOrigin);
      }

      return jsonResp({ error: "not_found" }, 404, allowedOrigin);
    } catch (err) {
      return jsonResp(
        { error: "internal_error", error_description: (err && err.message) || String(err) },
        500,
        allowedOrigin
      );
    }
  },
};
