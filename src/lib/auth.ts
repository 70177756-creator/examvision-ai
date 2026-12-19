import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { eq, sql } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { users } from "@/db/schema";
import { secret } from "./secrets";

export const SESSION_COOKIE_NAME = "examvision_session";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: "teacher" | "admin";
  department: string;
}

function getJwtSecret(): Uint8Array {
  secret("PII_MASK_SALT");
  return new TextEncoder().encode(secret("AUTH_SECRET"));
}

export async function signSessionToken(user: AuthUser): Promise<string> {
  const id = crypto.randomUUID();
  const token = await new SignJWT({
    sub: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    department: user.department,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(id)
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getJwtSecret());
  const { db } = await getDbConnection();
  if (!db) throw new Error("Unavailable");
  await db.execute(sql`insert into app_sessions values (${id}, ${user.id}, now() + interval '7 days')`);
  return token;
}

export async function verifySessionToken(token: string): Promise<AuthUser | null> {
  const key = getJwtSecret();
  let payload;
  try {
    ({ payload } = await jwtVerify(token, key, { algorithms: ["HS256"], requiredClaims: ["exp","sub","jti"] }));
  } catch {
    return null;
  }
  const { db } = await getDbConnection();
  if (!db) throw new Error("Unavailable");
  const session = await db.execute(sql`select 1 from app_sessions where id = ${payload.jti} and user_id = ${payload.sub} and expires_at > now()`);
  if (!session.rows.length) return null;
  if (!payload.sub || !payload.email) return null;
  return {
    id: String(payload.sub),
    name: String(payload.name || "Teacher"),
    email: String(payload.email),
    role: payload.role === "admin" ? "admin" : "teacher",
    department: String(payload.department || ""),
  };
}

/** Returns the signed-in user, or null when nobody is signed in. */
export async function getCurrentSessionUser(): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  const verified = await verifySessionToken(token);
  if (!verified) return null;

  const { db } = await getDbConnection();
  if (!db) throw new Error("Unavailable");
  const rows = await db.select().from(users).where(eq(users.id, verified.id)).limit(1);
  if (!rows[0]) return null; // account was removed
  return {
    id: rows[0].id,
    name: rows[0].name,
    email: rows[0].email,
    role: rows[0].role === "admin" ? "admin" : "teacher",
    department: rows[0].department,
  };
}

export async function revokeSession(token?: string) {
  if (!token || !await verifySessionToken(token)) return;
  const { payload } = await jwtVerify(token, getJwtSecret(), { algorithms: ["HS256"] });
  const { db } = await getDbConnection();
  await db!.execute(sql`delete from app_sessions where id = ${payload.jti}`);
}
