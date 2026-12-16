import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, signSessionToken } from "@/lib/auth";
import { resolveNeonAuthBaseUrl } from "@/lib/emailValidator";
import { findOrCreateVerifiedUser } from "@/lib/upsertAuthUser";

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

async function finishSocialSignIn(
  origin: string,
  email: string,
  name?: string
): Promise<NextResponse> {
  const user = await findOrCreateVerifiedUser({ email, name });
  const token = await signSessionToken(user);
  const res = NextResponse.redirect(new URL("/", origin));
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  res.cookies.delete("examvision_oauth_state");
  res.cookies.delete("examvision_neon_challenge");
  return res;
}

export async function GET(req: NextRequest) {
  const origin = resolvePublicOrigin(req);
  const params = req.nextUrl.searchParams;
  const mode = params.get("mode");
  const provider = (params.get("provider") || "").toLowerCase();

  if (params.get("error")) {
    return redirectWithNotice(origin, "Sign-in was cancelled or denied.");
  }

  // Mode A: Managed Neon Auth Social Callback (exchanges neon_auth_session_verifier)
  const verifier =
    params.get("neon_auth_session_verifier") || params.get("session_verifier");
  if (mode === "neon" || verifier) {
    const neonAuthUrl = resolveNeonAuthBaseUrl();
    const challenge = req.cookies.get("examvision_neon_challenge")?.value || "";
    if (!neonAuthUrl || !verifier) {
      return redirectWithNotice(origin, "Could not complete social sign-in. Please try again.");
    }

    try {
      const sessionUrl = new URL(`${neonAuthUrl}/get-session`);
      sessionUrl.searchParams.set("neon_auth_session_verifier", verifier);
      const cookieHeader = challenge
        ? `__Secure-neon-auth.session_challenge=${challenge}; __Secure-neon-auth.session_challange=${challenge}`
        : "";

      const res = await fetch(sessionUrl.toString(), {
        method: "GET",
        headers: {
          Origin: origin,
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        },
        cache: "no-store",
      });

      if (res.ok) {
        const data = await res.json();
        const email = String(data?.user?.email || "").trim().toLowerCase();
        const name = String(data?.user?.name || "").trim();
        if (email) {
          return await finishSocialSignIn(origin, email, name);
        }
      }
    } catch {
      // Fall through
    }
    return redirectWithNotice(origin, "Could not verify social sign-in session. Please try again.");
  }

  // Mode B: Direct OAuth 2.0 Authorization Code Callback (Google / GitHub / Microsoft)
  const code = params.get("code") || "";
  const state = params.get("state") || "";
  const expectedState = req.cookies.get("examvision_oauth_state")?.value || "";

  if (!code || !state || !expectedState || state !== expectedState) {
    return redirectWithNotice(origin, "Sign-in session expired. Please try again.");
  }

  const redirectUri = `${origin}/api/auth/oauth/callback?provider=${provider}`;

  try {
    if (provider === "google") {
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: (process.env.GOOGLE_CLIENT_ID || "").trim(),
          client_secret: (process.env.GOOGLE_CLIENT_SECRET || "").trim(),
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.access_token) {
        return redirectWithNotice(origin, "Google sign-in failed. Please try again.");
      }
      const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const profile = await profileRes.json();
      if (!profile?.email) {
        return redirectWithNotice(origin, "Google account did not return an email address.");
      }
      return await finishSocialSignIn(origin, profile.email, profile.name);
    }

    if (provider === "github") {
      const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          client_id: (process.env.GITHUB_CLIENT_ID || "").trim(),
          client_secret: (process.env.GITHUB_CLIENT_SECRET || "").trim(),
          code,
          redirect_uri: redirectUri,
        }),
      });
      const tokenData = await tokenRes.json();
      if (!tokenData?.access_token) {
        return redirectWithNotice(origin, "GitHub sign-in failed. Please try again.");
      }
      const ghHeaders = {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "ExamVision-AI",
      };
      const [userRes, emailsRes] = await Promise.all([
        fetch("https://api.github.com/user", { headers: ghHeaders }),
        fetch("https://api.github.com/user/emails", { headers: ghHeaders }),
      ]);
      const ghUser = await userRes.json();
      const ghEmails = await emailsRes.json();
      const primaryVerified = Array.isArray(ghEmails)
        ? ghEmails.find((e: { primary?: boolean; verified?: boolean; email?: string }) => e.primary && e.verified) ||
          ghEmails.find((e: { verified?: boolean; email?: string }) => e.verified)
        : null;
      const email = primaryVerified?.email || ghUser?.email;
      if (!email) {
        return redirectWithNotice(origin, "No verified email found on your GitHub account.");
      }
      return await finishSocialSignIn(origin, email, ghUser?.name || ghUser?.login);
    }

    if (provider === "microsoft") {
      const tokenRes = await fetch(
        "https://login.microsoftonline.com/common/oauth2/v2.0/token",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: (process.env.MICROSOFT_CLIENT_ID || "").trim(),
            client_secret: (process.env.MICROSOFT_CLIENT_SECRET || "").trim(),
            code,
            redirect_uri: redirectUri,
            grant_type: "authorization_code",
          }),
        }
      );
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.access_token) {
        return redirectWithNotice(origin, "Microsoft sign-in failed. Please try again.");
      }
      const graphRes = await fetch("https://graph.microsoft.com/v1.0/me", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const me = await graphRes.json();
      const email = me?.mail || me?.userPrincipalName;
      if (!email) {
        return redirectWithNotice(origin, "No email found on your Microsoft account.");
      }
      return await finishSocialSignIn(origin, email, me?.displayName);
    }
  } catch {
    return redirectWithNotice(origin, "An error occurred during social sign-in.");
  }

  return redirectWithNotice(origin, "Unsupported OAuth callback.");
}
