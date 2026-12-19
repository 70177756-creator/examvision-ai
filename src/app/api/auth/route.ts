import { guarded, clientKey, limit } from "@/lib/security";
import bcrypt from "bcryptjs";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { eq, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDbConnection } from "@/db";
import { users } from "@/db/schema";
import { getInMemoryStore } from "@/lib/inMemoryStore";
import {
  AuthUser,
  revokeSession,
  getCurrentSessionUser,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from "@/lib/auth";
import { verifyEmailDomainExists } from "@/lib/emailValidator";
import { sendEmailVerificationOtp, verifyEmailOtpCode } from "@/lib/emailOtpService";
import { getGlobalAppConfig, resolveInitialUserRole } from "@/lib/quotaAndSettings";
import { findOrCreateVerifiedUser } from "@/lib/upsertAuthUser";

const GOOGLE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs")
);

function withSessionCookie(res: NextResponse, token: string): NextResponse {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}

function resolveRequestOrigin(req: NextRequest): string {
  return req.nextUrl.origin;
}

async function detectAuthCapabilities(origin: string): Promise<{
  googleOAuthRedirect: boolean;
  googleClientId: string;
  microsoft: boolean;
  github: boolean;
}> {
  const appCfg = await getGlobalAppConfig();
  const googleClientId = (
    process.env.GOOGLE_CLIENT_ID ||
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
    appCfg.googleClientId ||
    ""
  ).trim();

  let googleOAuthRedirect = Boolean(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
  );
  let microsoft = Boolean(
    process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET
  );
  let github = Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);

  try {
    const { db, isNeonCloud } = await getDbConnection();
    if (db && isNeonCloud) {
      const res = await db.execute(
        sql`SELECT social_providers, trusted_origins, allow_localhost FROM neon_auth.project_config LIMIT 1`
      );
      const row =
        (res as unknown as { rows?: Record<string, unknown>[] })?.rows?.[0] ??
        (Array.isArray(res) ? (res[0] as Record<string, unknown>) : null);

      if (row) {
        const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
        const trustedList = Array.isArray(row.trusted_origins)
          ? (row.trusted_origins as string[]).map((u) => String(u).replace(/\/+$/, ""))
          : [];
        const originAllowed =
          (isLocal && Boolean(row.allow_localhost)) || trustedList.includes(origin);

        if (originAllowed && Array.isArray(row.social_providers)) {
          const ids = new Set(
            (row.social_providers as { id?: string }[]).map((p) =>
              String(p?.id || "").toLowerCase()
            )
          );
          if (ids.has("google")) googleOAuthRedirect = true;
          if (ids.has("microsoft")) microsoft = true;
          if (ids.has("github")) github = true;
        }
      }
    }
  } catch {
    // Ignore if neon_auth schema is absent
  }

  return {
    googleOAuthRedirect,
    googleClientId,
    microsoft,
    github,
  };
}

async function handleGET(req: NextRequest) {
  const origin = resolveRequestOrigin(req);
  const [user, capabilities] = await Promise.all([
    getCurrentSessionUser(),
    detectAuthCapabilities(origin),
  ]);
  return NextResponse.json({
    user,
    googleClientId: capabilities.googleClientId,
    socialProviders: {
      google: true, // Always available without breaking (GIS / OAuth / Verified Google Inbox)
      googleNativeOAuth: capabilities.googleOAuthRedirect,
      microsoft: capabilities.microsoft,
      github: capabilities.github,
    },
  });
}

async function handlePOST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const action = body.action as
    | "login"
    | "register"
    | "logout"
    | "send_verification_code"
    | "login_otp"
    | "google_id_token"
    | "google_email_verify";

  if (action === "logout") {
    const res = NextResponse.json({ ok: true });
    await revokeSession(req.cookies.get(SESSION_COOKIE_NAME)?.value);
    res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  }

  const kind = action === "send_verification_code" ? "OTP_SEND" :
    ["login_otp", "register", "google_email_verify"].includes(action) ? "OTP_VERIFY" : "LOGIN";
  await limit(kind, clientKey(req));
  if (kind !== "LOGIN") await limit(kind, "email:" + String(body.email || "").trim().toLowerCase());

  // 1. Google Identity Services (GIS) Cryptographic ID Token Verification
  if (action === "google_id_token") {
    const credential = String(body.credential || "").trim();
    const appCfg = await getGlobalAppConfig();
    const clientId = (
      process.env.GOOGLE_CLIENT_ID ||
      process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
      appCfg.googleClientId ||
      ""
    ).trim();

    if (!credential || !clientId) {
      return NextResponse.json(
        { error: "Google credential could not be verified." },
        { status: 400 }
      );
    }

    let payload;
    try {
      ({ payload } = await jwtVerify(credential, GOOGLE_JWKS, {
        issuer: ["https://accounts.google.com", "accounts.google.com"],
        audience: clientId,
      }));
      const email = String(payload.email || "").trim().toLowerCase();
      if (!email || payload.email_verified !== true) {
        return NextResponse.json(
          { error: "Your Google account email is not verified." },
          { status: 400 }
        );
      }
    } catch {
      return NextResponse.json(
        { error: "Google sign-in token expired or invalid. Please try again." },
        { status: 401 }
      );
    }
    const authUser = await findOrCreateVerifiedUser({
      email: String(payload.email).trim().toLowerCase(),
      name: String(payload.name || ""),
    });
    const token = await signSessionToken(authUser);
    return withSessionCookie(NextResponse.json({ ok: true, user: authUser }), token);
  }

  const { db } = await getDbConnection();
  const rawEmail = String(body.email || "").trim().toLowerCase();

  // 2. Seamless Continue with Google Inbox Verification (creates or signs into verified Google account!)
  if (action === "google_email_verify") {
    const domainCheck = await verifyEmailDomainExists(rawEmail);
    if (!domainCheck.valid) {
      return NextResponse.json({ error: domainCheck.error }, { status: 400 });
    }
    const otpCheck = await verifyEmailOtpCode(
      domainCheck.normalizedEmail,
      String(body.otp || ""),req.nextUrl.origin
    );
    if (!otpCheck.ok) {
      return NextResponse.json({ error: otpCheck.error }, { status: 400 });
    }
    const authUser = await findOrCreateVerifiedUser({
      email: domainCheck.normalizedEmail,
      name: String(body.name || "").trim(),
    });
    const token = await signSessionToken(authUser);
    return withSessionCookie(NextResponse.json({ ok: true, user: authUser }), token);
  }

  // 3. Step 1: Validate real email existence (DNS MX) & send 6-digit verification code to inbox
  if (action === "send_verification_code") {
    const purpose = body.purpose as "register" | "login_otp" | "google_continue";

    const domainCheck = await verifyEmailDomainExists(rawEmail);
    if (!domainCheck.valid) {
      return NextResponse.json({ error: domainCheck.error }, { status: 400 });
    }
    const cleanEmail = domainCheck.normalizedEmail;

    const existingAccount = !db
      ? getInMemoryStore().users.find((u) => u.email === cleanEmail) ?? null
      : (await db.select().from(users).where(eq(users.email, cleanEmail)).limit(1))[0] ??
        null;

    if (purpose === "google_continue") {
      const appCfg = await getGlobalAppConfig();
      if (!existingAccount && !appCfg.signupsEnabled) {
        return NextResponse.json(
          { error: "New account registrations are temporarily paused." },
          { status: 403 }
        );
      }
    } else if (purpose === "register") {
      const appCfg = await getGlobalAppConfig();
      if (!appCfg.signupsEnabled) {
        return NextResponse.json(
          { error: "New account registrations are temporarily paused by the administrator." },
          { status: 403 }
        );
      }
      const name = String(body.name || "").trim();
      const password = String(body.password || "");
      if (name.length < 2) {
        return NextResponse.json({ error: "Please enter your full name." }, { status: 400 });
      }
      if (password.length < 8) {
        return NextResponse.json(
          { error: "Password must be at least 8 characters long." },
          { status: 400 }
        );
      }
      if (existingAccount) {
        return NextResponse.json(
          { error: "This email is already verified and registered. Please sign in instead." },
          { status: 409 }
        );
      }
    } else {
      if (!existingAccount) {
        return NextResponse.json(
          {
            error:
              "No account found for this email. Please switch to 'Sign Up' to verify your email first.",
          },
          { status: 404 }
        );
      }
    }

    const sent = await sendEmailVerificationOtp(cleanEmail,req.nextUrl.origin);
    if (!sent.ok) {
      return NextResponse.json(
        {
          error: sent.error || "Could not send verification code.",
          cooldownSeconds: sent.cooldownSeconds,
        },
        sent.cooldownSeconds ? { status: 429, headers: { "Retry-After": String(sent.cooldownSeconds) } } : { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      email: sent.email,
      isExistingAccount: Boolean(existingAccount),
      message: `A 6-digit verification code has been sent to ${sent.email}.`,
    });
  }

  // 4. Sign-In with 6-digit code (for existing verified users)
  if (action === "login_otp") {
    const domainCheck = await verifyEmailDomainExists(rawEmail);
    if (!domainCheck.valid) {
      return NextResponse.json({ error: domainCheck.error }, { status: 400 });
    }
    const cleanEmail = domainCheck.normalizedEmail;

    const existingAccount = !db
      ? getInMemoryStore().users.find((u) => u.email === cleanEmail) ?? null
      : (await db.select().from(users).where(eq(users.email, cleanEmail)).limit(1))[0] ??
        null;

    if (!existingAccount) {
      return NextResponse.json(
        {
          error:
            "No account found for this email. Please use 'Sign Up' to verify your email first.",
        },
        { status: 404 }
      );
    }

    const otpCheck = await verifyEmailOtpCode(cleanEmail, String(body.otp || ""),req.nextUrl.origin);
    if (!otpCheck.ok) {
      return NextResponse.json({ error: otpCheck.error }, { status: 400 });
    }

    const authUser: AuthUser = {
      id: existingAccount.id,
      name: existingAccount.name,
      email: existingAccount.email,
      role: existingAccount.role === "admin" ? "admin" : "teacher",
      department: existingAccount.department,
    };
    const token = await signSessionToken(authUser);
    return withSessionCookie(NextResponse.json({ ok: true, user: authUser }), token);
  }

  const password = String(body.password || "");
  if (!rawEmail || !password) {
    return NextResponse.json({ error: "Please enter your email and password." }, { status: 400 });
  }

  const emailCheck = await verifyEmailDomainExists(rawEmail);
  if (!emailCheck.valid) {
    return NextResponse.json({ error: emailCheck.error }, { status: 400 });
  }
  const email = emailCheck.normalizedEmail;

  // 5. Step 2 of New User Sign-Up: Verify 6-digit code -> create account -> prompt Sign In
  if (action === "register") {
    const name = String(body.name || "").trim();
    const department = String(body.department || "").trim();
    const otp = String(body.otp || "").trim();

    if (name.length < 2) {
      return NextResponse.json({ error: "Please enter your full name." }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters long." },
        { status: 400 }
      );
    }

    const otpCheck = await verifyEmailOtpCode(email, otp,req.nextUrl.origin);
    if (!otpCheck.ok) {
      return NextResponse.json({ error: otpCheck.error }, { status: 400 });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const id = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const role = await resolveInitialUserRole(email);

    if (!db) {
      const mem = getInMemoryStore();
      if (mem.users.some((u) => u.email === email)) {
        return NextResponse.json(
          { error: "An account with this email already exists. Please sign in." },
          { status: 409 }
        );
      }
      mem.users.push({ id, name, email, passwordHash, role, department });
    } else {
      const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (existing.length > 0) {
        return NextResponse.json(
          { error: "An account with this email already exists. Please sign in." },
          { status: 409 }
        );
      }
      await db.insert(users).values({ id, name, email, passwordHash, role, department });
    }

    return NextResponse.json({
      ok: true,
      verifiedAndRegistered: true,
      email,
      message: "Email verified! Your account is ready — please sign in below.",
    });
  }

  // 6. Standard Email + Password Sign In
  let targetUser: {
    id: string;
    name: string;
    email: string;
    passwordHash: string;
    role: string;
    department: string;
  } | null = null;

  if (!db) {
    targetUser = getInMemoryStore().users.find((u) => u.email === email) ?? null;
  } else {
    const found = await db.select().from(users).where(eq(users.email, email)).limit(1);
    targetUser = found[0] ?? null;
  }

  if (!targetUser) {
    return NextResponse.json(
      {
        error:
          "No account found for this email. Tap 'Sign Up' above to verify your email and create an account.",
      },
      { status: 404 }
    );
  }

  if (!(await bcrypt.compare(password, targetUser.passwordHash))) {
    return NextResponse.json(
      { error: "Incorrect password. Please try again." },
      { status: 401 }
    );
  }

  const authUser: AuthUser = {
    id: targetUser.id,
    name: targetUser.name,
    email: targetUser.email,
    role: targetUser.role === "admin" ? "admin" : "teacher",
    department: targetUser.department,
  };
  const token = await signSessionToken(authUser);
  return withSessionCookie(NextResponse.json({ ok: true, user: authUser }), token);
}

export const GET = guarded(handleGET);
export const POST = guarded(handlePOST);
