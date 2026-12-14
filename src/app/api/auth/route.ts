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

export async function GET() {
  const user = await getCurrentSessionUser();
  return NextResponse.json({ user });
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { db } = await getDbConnection();
  const action = body.action as "login" | "register" | "logout";

  if (action === "logout") {
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  }

  const email = String(body.email || "")
    .trim()
    .toLowerCase();
  const password = String(body.password || "");

  if (!email || !password) {
    return NextResponse.json(
      { error: "Email and password are required." },
      { status: 400 }
    );
  }

  if (action === "register") {
    const role: "teacher" | "admin" = body.role === "admin" ? "admin" : "teacher";
    const name = String(body.name || email.split("@")[0]).trim();
    const department = String(body.department || "AP & BISE STEM Dept").trim();
    const passwordHash = await bcrypt.hash(password, 10);
    const id = `usr-${Date.now()}`;

    if (!db) {
      const mem = getInMemoryStore();
      if (mem.users.some((u) => u.email === email)) {
        return NextResponse.json(
          { error: "An account with this email already exists." },
          { status: 409 }
        );
      }
      mem.users.push({ id, name, email, passwordHash, role, department });
    } else {
      const existing = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      if (existing.length > 0) {
        return NextResponse.json(
          { error: "An account with this email already exists." },
          { status: 409 }
        );
      }
      await db.insert(users).values({
        id,
        name,
        email,
        passwordHash,
        role,
        department,
      });
    }

    const authUser: AuthUser = { id, name, email, role, department };
    const token = await signSessionToken(authUser);
    const res = NextResponse.json({ ok: true, user: authUser });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
    return res;
  }

  // Default: login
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
    const found = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    targetUser = found[0] ?? null;
  }

  if (!targetUser) {
    return NextResponse.json(
      { error: "Invalid email or password." },
      { status: 401 }
    );
  }

  const valid = await bcrypt.compare(password, targetUser.passwordHash);
  if (!valid) {
    return NextResponse.json(
      { error: "Invalid email or password." },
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
  const res = NextResponse.json({ ok: true, user: authUser });
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}
