import bcrypt from "bcryptjs";
import crypto from "crypto";
import { eq } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { users } from "@/db/schema";
import { AuthUser } from "@/lib/auth";
import { getInMemoryStore } from "@/lib/inMemoryStore";
import { getGlobalAppConfig, resolveInitialUserRole } from "@/lib/quotaAndSettings";

/**
 * Finds an existing teacher account by email or creates a verified account
 * when signing in via OAuth (Google / GitHub / Microsoft) or passwordless Email OTP.
 */
export async function findOrCreateVerifiedUser(params: {
  email: string;
  name?: string;
  department?: string;
}): Promise<AuthUser> {
  const email = params.email.trim().toLowerCase();
  const fallbackName =
    (params.name || "").trim() ||
    email
      .split("@")[0]
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  const department = (params.department || "").trim();

  const { db } = await getDbConnection();
  if (!db) {
    const mem = getInMemoryStore();
    const existing = mem.users.find((u) => u.email === email);
    if (existing) {
      return {
        id: existing.id,
        name: existing.name,
        email: existing.email,
        role: existing.role,
        department: existing.department,
      };
    }
    if (!(await getGlobalAppConfig()).signupsEnabled) throw new Error("Registration disabled");
    const role = await resolveInitialUserRole(email);
    const id = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const randomPwHash = await bcrypt.hash(crypto.randomUUID(), 10);
    mem.users.push({
      id,
      name: fallbackName,
      email,
      passwordHash: randomPwHash,
      role,
      department,
    });
    return { id, name: fallbackName, email, role, department };
  }

  const found = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (found[0]) {
    return {
      id: found[0].id,
      name: found[0].name,
      email: found[0].email,
      role: found[0].role === "admin" ? "admin" : "teacher",
      department: found[0].department,
    };
  }

  if (!(await getGlobalAppConfig()).signupsEnabled) throw new Error("Registration disabled");
  const role = await resolveInitialUserRole(email);
  const id = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const randomPwHash = await bcrypt.hash(crypto.randomUUID(), 10);
  await db.insert(users).values({
    id,
    name: fallbackName,
    email,
    passwordHash: randomPwHash,
    role,
    department,
  });

  return { id, name: fallbackName, email, role, department };
}
