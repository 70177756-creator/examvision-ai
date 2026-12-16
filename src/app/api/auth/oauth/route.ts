import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { resolveNeonAuthBaseUrl } from "@/lib/emailValidator";

type SocialProvider = "google" | "github" | "microsoft";

const SUPPORTED_PROVIDERS = new Set<SocialProvider>(["google", "github", "microsoft"]);

function resolvePublicOrigin(req: NextRequest): string {
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
  const host =
    req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host;
  return `${proto}://${host}`.replace(/\/+$/, "");
}

function redirectWithNotice(origin: string, message: string): NextResponse {
  const target = new URL("/", origin);
  target.searchParams.set("oauth_notice", message);
  return NextResponse.redirect(target);
}

export async function GET(req: NextRequest) {
  const providerRaw = (req.nextUrl.searchParams.get("provider") || "").toLowerCase() as SocialProvider;
  const origin = resolvePublicOrigin(req);

  if (!SUPPORTED_PROVIDERS.has(providerRaw)) {
    return redirectWithNotice(origin, "Unsupported sign-in provider.");
  }

  const state = crypto.randomBytes(24).toString("hex");
  const callbackUri = `${origin}/api/auth/oauth/callback?provider=${providerRaw}`;

  // 1. Direct Google OAuth 2.0 (if GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET are configured)
  if (
    providerRaw === "google" &&
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET
  ) {
    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID.trim());
    authUrl.searchParams.set("redirect_uri", callbackUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid email profile");
    authUrl.searchParams.set("prompt", "select_account");
    authUrl.searchParams.set("state", state);

    const res = NextResponse.redirect(authUrl);
    res.cookies.set("examvision_oauth_state", state, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 600,
    });
    return res;
  }

  // 2. Direct GitHub OAuth 2.0 (if GITHUB_CLIENT_ID & GITHUB_CLIENT_SECRET are configured)
  if (
    providerRaw === "github" &&
    process.env.GITHUB_CLIENT_ID &&
    process.env.GITHUB_CLIENT_SECRET
  ) {
    const authUrl = new URL("https://github.com/login/oauth/authorize");
    authUrl.searchParams.set("client_id", process.env.GITHUB_CLIENT_ID.trim());
    authUrl.searchParams.set("redirect_uri", callbackUri);
    authUrl.searchParams.set("scope", "read:user user:email");
    authUrl.searchParams.set("state", state);

    const res = NextResponse.redirect(authUrl);
    res.cookies.set("examvision_oauth_state", state, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 600,
    });
    return res;
  }

  // 3. Direct Microsoft / Entra ID OAuth 2.0 (if MICROSOFT_CLIENT_ID & MICROSOFT_CLIENT_SECRET are configured)
  if (
    providerRaw === "microsoft" &&
    process.env.MICROSOFT_CLIENT_ID &&
    process.env.MICROSOFT_CLIENT_SECRET
  ) {
    const authUrl = new URL(
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize"
    );
    authUrl.searchParams.set("client_id", process.env.MICROSOFT_CLIENT_ID.trim());
    authUrl.searchParams.set("redirect_uri", callbackUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid email profile User.Read");
    authUrl.searchParams.set("response_mode", "query");
    authUrl.searchParams.set("state", state);

    const res = NextResponse.redirect(authUrl);
    res.cookies.set("examvision_oauth_state", state, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 600,
    });
    return res;
  }

  // 4. Managed Neon Auth Social Sign-In (Google Shared OAuth enabled out of the box!)
  const neonAuthUrl = resolveNeonAuthBaseUrl();
  if (neonAuthUrl) {
    try {
      const neonCallback = `${origin}/api/auth/oauth/callback?mode=neon&provider=${providerRaw}`;
      const upstream = await fetch(`${neonAuthUrl}/sign-in/social`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
        },
        body: JSON.stringify({
          provider: providerRaw,
          callbackURL: neonCallback,
          disableRedirect: true,
        }),
      });

      const payload = await upstream.json().catch(() => ({}));

      if (upstream.ok && payload?.url) {
        const setCookies =
          typeof upstream.headers.getSetCookie === "function"
            ? upstream.headers.getSetCookie()
            : [upstream.headers.get("set-cookie") || ""].filter(Boolean);

        let challengeValue = "";
        for (const sc of setCookies) {
          const match = sc.match(/session_chall[ae]nge=([^;]+)/);
          if (match?.[1]) {
            challengeValue = match[1];
            break;
          }
        }

        const res = NextResponse.redirect(payload.url);
        if (challengeValue) {
          res.cookies.set("examvision_neon_challenge", challengeValue, {
            httpOnly: true,
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production",
            path: "/",
            maxAge: 600,
          });
        }
        return res;
      }

      const errCode = String(payload?.code || "");
      const label =
        providerRaw.charAt(0).toUpperCase() + providerRaw.slice(1);

      if (errCode === "INVALID_CALLBACKURL" || upstream.status === 403) {
        return redirectWithNotice(
          origin,
          `To activate ${label} Sign-In on ${origin}, add "${origin}" under Trusted Domains in your Auth settings — or sign in right now using Email Verification below.`
        );
      }

      if (errCode === "PROVIDER_NOT_SUPPORTED") {
        return redirectWithNotice(
          origin,
          `${label} Sign-In is not enabled yet for this workspace. Use Continue with Google or Email Verification below.`
        );
      }
    } catch {
      // Fall through
    }
  }

  const label = providerRaw.charAt(0).toUpperCase() + providerRaw.slice(1);
  return redirectWithNotice(
    origin,
    `${label} Sign-In is not configured yet. Please use Email Verification below.`
  );
}
