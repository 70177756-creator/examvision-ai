import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { users } from "@/db/schema";
import { getInMemoryStore } from "@/lib/inMemoryStore";

export const SESSION_COOKIE_NAME = "examvision_session";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: "teacher" | "admin";
  department: string;
}

function getJwtSecret(): Uint8Array {
  const secret =
    process.env.AUTH_SECRET || "examvision-ai-neon-jwt-secret-2026-pk-bise";
  return new TextEncoder().encode(secret);
}

export async function signSessionToken(user: AuthUser): Promise<string> {
  return await new SignJWT({
    sub: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    department: user.department,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getJwtSecret());
}

export async function verifySessionToken(token: string): Promise<AuthUser | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    if (!payload.sub || !payload.email) return null;
    return {
      id: String(payload.sub),
      name: String(payload.name || "Teacher"),
      email: String(payload.email),
      role: payload.role === "admin" ? "admin" : "teacher",
      department: String(payload.department || "AP & BISE STEM Dept"),
    };
  } catch {
    return null;
  }
}

export async function getCurrentSessionUser(): Promise<AuthUser> {
  const { db } = await getDbConnection();
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (token) {
      const verified = await verifySessionToken(token);
      if (verified) {
        if (!db) {
          const memUser = getInMemoryStore().users.find((u) => u.id === verified.id);
          return memUser
            ? {
                id: memUser.id,
                name: memUser.name,
                email: memUser.email,
                role: memUser.role,
                department: memUser.department,
              }
            : verified;
        }
        const rows = await db
          .select()
          .from(users)
          .where(eq(users.id, verified.id))
          .limit(1);
        if (rows[0]) {
          return {
            id: rows[0].id,
            name: rows[0].name,
            email: rows[0].email,
            role: rows[0].role === "admin" ? "admin" : "teacher",
            department: rows[0].department,
          };
        }
      }
    }
  } catch {
    // Fallback to default seeded teacher
  }

  if (db) {
    const defaultTeacher = await db
      .select()
      .from(users)
      .where(eq(users.email, "maya.lin@examvision.edu.pk"))
      .limit(1);
    if (defaultTeacher[0]) {
      return {
        id: defaultTeacher[0].id,
        name: defaultTeacher[0].name,
        email: defaultTeacher[0].email,
        role: defaultTeacher[0].role === "admin" ? "admin" : "teacher",
        department: defaultTeacher[0].department,
      };
    }
  }

  return {
    id: "usr-maya-lin",
    name: "Dr. Maya Lin",
    email: "maya.lin@examvision.edu.pk",
    role: "teacher",
    department: "AP & BISE STEM Dept",
  };
}
