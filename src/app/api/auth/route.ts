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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  const action = body.action as "login" | "register" | "logout";

  if (action === "logout") {
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  }

  const { db } = await getDbConnection();
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");

  if (!email || !password) {
    return NextResponse.json({ error: "Please enter your email and password." }, { status: 400 });
  }
  if (!EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
  }

  if (action === "register") {
    const name = String(body.name || "").trim();
    const department = String(body.department || "").trim();
    if (name.length < 2) {
      return NextResponse.json({ error: "Please enter your full name." }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters long." },
        { status: 400 }
      );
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

  // Sign in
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
