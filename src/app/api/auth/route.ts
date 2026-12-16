import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDbConnection } from "@/db";
import { users } from "@/db/schema";
import { getInMemoryStore } from "@/lib/inMemoryStore";
import {
  AuthUser,
  getCurrentSessionUser,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from "@/lib/auth";
import { verifyEmailDomainExists } from "@/lib/emailValidator";
import { sendEmailVerificationOtp, verifyEmailOtpCode } from "@/lib/emailOtpService";
import { findOrCreateVerifiedUser } from "@/lib/upsertAuthUser";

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

export async function GET() {
  const user = await getCurrentSessionUser();
  return NextResponse.json({ user });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const action = body.action as
    | "login"
    | "register"
    | "logout"
    | "send_verification_code"
    | "login_otp";

  if (action === "logout") {
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  }

  const { db } = await getDbConnection();
  const rawEmail = String(body.email || "").trim().toLowerCase();

  // Step 1 of Signup or Passwordless Login: Verify email domain exists + send real 6-digit OTP to inbox
  if (action === "send_verification_code") {
    const purpose = body.purpose === "login_otp" ? "login_otp" : "register";

    if (purpose === "register") {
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

      // Check if account already exists before sending signup OTP
      const alreadyExists = !db
        ? getInMemoryStore().users.some((u) => u.email === rawEmail)
        : (await db.select({ id: users.id }).from(users).where(eq(users.email, rawEmail)).limit(1))
            .length > 0;

      if (alreadyExists) {
        return NextResponse.json(
          { error: "An account with this email already exists. Please sign in instead." },
          { status: 409 }
        );
      }
    }

    const sent = await sendEmailVerificationOtp(rawEmail);
    if (!sent.ok) {
      return NextResponse.json(
        { error: sent.error || "Could not verify email address.", cooldownSeconds: sent.cooldownSeconds },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      email: sent.email,
      message: `We sent a 6-digit verification code to ${sent.email}.`,
    });
  }

  // Passwordless Sign-In / Instant Account Verification via 6-digit Email OTP
  if (action === "login_otp") {
    const domainCheck = await verifyEmailDomainExists(rawEmail);
    if (!domainCheck.valid) {
      return NextResponse.json({ error: domainCheck.error }, { status: 400 });
    }
    const otpCheck = await verifyEmailOtpCode(domainCheck.normalizedEmail, String(body.otp || ""));
    if (!otpCheck.ok) {
      return NextResponse.json({ error: otpCheck.error }, { status: 400 });
    }
    const authUser = await findOrCreateVerifiedUser({
      email: domainCheck.normalizedEmail,
      name: body.name,
    });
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

  // Step 2 of Signup: Verify the 6-digit OTP code from inbox, then create account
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

    const otpCheck = await verifyEmailOtpCode(email, otp);
    if (!otpCheck.ok) {
      return NextResponse.json({ error: otpCheck.error }, { status: 400 });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const id = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const role: "teacher" = "teacher";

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

    const authUser: AuthUser = { id, name, email, role, department };
    const token = await signSessionToken(authUser);
    return withSessionCookie(NextResponse.json({ ok: true, user: authUser, isNew: true }), token);
  }

  // Standard Email + Password Sign In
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

  if (!targetUser || !(await bcrypt.compare(password, targetUser.passwordHash))) {
    return NextResponse.json({ error: "Incorrect email or password." }, { status: 401 });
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
