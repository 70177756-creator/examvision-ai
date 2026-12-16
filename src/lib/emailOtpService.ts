import crypto from "crypto";
import { sql } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { resolveNeonAuthBaseUrl, verifyEmailDomainExists } from "@/lib/emailValidator";

const recentSendTimestamps = new Map<string, number>();
const localFallbackOtps = new Map<
  string,
  { hashes: string[]; expiresAt: number; attempts: number }
>();

/**
 * Matches Better-Auth / Neon Auth's exact SHA-256 base64url OTP hashing format.
 */
function sha256Base64Url(otp: string): string {
  return crypto.createHash("sha256").update(otp).digest("base64url");
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractRows(res: unknown): Record<string, unknown>[] {
  if (Array.isArray(res)) return res as Record<string, unknown>[];
  const maybe = res as { rows?: Record<string, unknown>[] };
  return Array.isArray(maybe?.rows) ? maybe.rows : [];
}

export interface SendOtpOutcome {
  ok: boolean;
  email: string;
  error?: string;
  cooldownSeconds?: number;
}

/**
 * Validates that the email domain exists (DNS MX check + disposable block),
 * sends a real 6-digit verification code to the user's inbox, and persists every
 * active OTP hash in PostgreSQL (`email_otp_tokens`) for 20 minutes so that:
 * 1) Serverless container restarts on Vercel never lose OTP state, and
 * 2) If Gmail threads multiple verification emails together, ANY unexpired 6-digit
 *    code sent to that email within the last 20 minutes verifies cleanly on the first click.
 */
export async function sendEmailVerificationOtp(rawEmail: string): Promise<SendOtpOutcome> {
  const check = await verifyEmailDomainExists(rawEmail);
  if (!check.valid) {
    return { ok: false, email: check.normalizedEmail, error: check.error };
  }
  const email = check.normalizedEmail;
  const now = Date.now();

  const { db, isNeonCloud } = await getDbConnection();

  // Check DB-backed 15-second cooldown to prevent accidental double-tap sends across serverless lambdas
  if (db) {
    try {
      const recentRes = await db.execute(
        sql`SELECT created_at FROM email_otp_tokens WHERE email = ${email} ORDER BY created_at DESC LIMIT 1`
      );
      const latest = extractRows(recentRes)[0];
      if (latest?.created_at) {
        const sentMs = new Date(String(latest.created_at)).getTime();
        if (now - sentMs < 15_000) {
          const wait = Math.max(1, Math.ceil((15_000 - (now - sentMs)) / 1000));
          return {
            ok: false,
            email,
            cooldownSeconds: wait,
            error: `A verification code was just sent. Please check your inbox (or wait ${wait}s to resend).`,
          };
        }
      }
    } catch {
      // ignore if table not ready
    }
  } else {
    const lastSent = recentSendTimestamps.get(email) || 0;
    if (now - lastSent < 15_000) {
      const wait = Math.ceil((15_000 - (now - lastSent)) / 1000);
      return {
        ok: false,
        email,
        cooldownSeconds: wait,
        error: `A verification code was just sent. Please check your inbox (or wait ${wait}s to resend).`,
      };
    }
  }

  // 1. Custom Resend API if configured
  const resendKey = (process.env.RESEND_API_KEY || "").trim();
  if (resendKey) {
    const code = String(crypto.randomInt(100000, 999999));
    const codeHash = sha256Base64Url(code);
    const fromAddr = (
      process.env.EMAIL_FROM || "ExamVision AI <onboarding@resend.dev>"
    ).trim();
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [email],
        subject: `${code} is your ExamVision AI verification code`,
        html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:10px">
          <h2 style="margin:0 0 8px;color:#0f172a">Verify your email address</h2>
          <p style="color:#475569;font-size:14px">Enter this 6-digit verification code in ExamVision AI to confirm your email:</p>
          <div style="margin:20px 0;padding:16px;background:#f1f5f9;border-radius:8px;text-align:center;font-size:28px;font-weight:700;letter-spacing:6px;color:#004ac6">${code}</div>
          <p style="color:#64748b;font-size:12px">This code expires in 20 minutes. If you did not request this, you can safely ignore this email.</p>
        </div>`,
      }),
    });
    if (res.ok) {
      if (db) {
        const tokenId = `otp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const expIso = new Date(now + 20 * 60 * 1000).toISOString();
        await db
          .execute(
            sql`INSERT INTO email_otp_tokens (id, email, otp_hash, attempts, expires_at)
                VALUES (${tokenId}, ${email}, ${codeHash}, 0, ${expIso}::timestamptz)`
          )
          .catch(() => undefined);
      }
      const prev = localFallbackOtps.get(email);
      localFallbackOtps.set(email, {
        hashes: [...(prev?.hashes || []), codeHash].slice(-5),
        expiresAt: now + 20 * 60 * 1000,
        attempts: 0,
      });
      recentSendTimestamps.set(email, now);
      return { ok: true, email };
    }
  }

  // 2. Managed Neon Auth Shared Email Service (uses type "sign-in" so brand-new emails receive a real 6-digit OTP)
  const neonAuthUrl = resolveNeonAuthBaseUrl();
  if (neonAuthUrl) {
    try {
      const res = await fetch(`${neonAuthUrl}/email-otp/send-verification-otp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          email,
          type: "sign-in",
        }),
      });

      if (res.ok) {
        recentSendTimestamps.set(email, now);

        // Archive the newly generated OTP hash into `email_otp_tokens` (20-minute window)
        // so previous unexpired codes in a Gmail conversation thread are NEVER lost if a second email is sent!
        if (db && isNeonCloud) {
          try {
            const identifier = `sign-in-otp-${email}`;
            const verifRes = await db.execute(
              sql`SELECT value FROM neon_auth.verification
                  WHERE identifier = ${identifier}
                  ORDER BY "createdAt" DESC
                  LIMIT 1`
            );
            const row = extractRows(verifRes)[0];
            const rawVal = String(row?.value || "");
            const hashPart = rawVal.split(":")[0]?.trim();
            if (hashPart) {
              const tokenId = `otp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
              const expIso = new Date(now + 20 * 60 * 1000).toISOString();
              await db.execute(
                sql`INSERT INTO email_otp_tokens (id, email, otp_hash, attempts, expires_at)
                    VALUES (${tokenId}, ${email}, ${hashPart}, 0, ${expIso}::timestamptz)`
              );
              await db.execute(
                sql`DELETE FROM email_otp_tokens WHERE expires_at < NOW()`
              );
            }
          } catch {
            // Non-fatal: verifyEmailOtpCode also checks neon_auth.verification directly
          }
        }

        return { ok: true, email };
      }

      const errBody = await res.json().catch(() => ({}));
      return {
        ok: false,
        email,
        error:
          errBody?.message ||
          errBody?.error ||
          "Could not send verification email right now. Please try again.",
      };
    } catch {
      return {
        ok: false,
        email,
        error: "Unable to reach the email verification service. Please try again.",
      };
    }
  }

  return {
    ok: false,
    email,
    error: "Email verification service is not configured.",
  };
}

export async function verifyEmailOtpCode(
  rawEmail: string,
  rawOtp: string
): Promise<{ ok: boolean; error?: string }> {
  const email = (rawEmail || "").trim().toLowerCase();
  const otp = (rawOtp || "").replace(/\D/g, "");

  if (!/^\d{6}$/.test(otp)) {
    return {
      ok: false,
      error: "Please enter the 6-digit verification code sent to your email.",
    };
  }

  const candidateHash = sha256Base64Url(otp);
  const { db, isNeonCloud } = await getDbConnection();

  // 1. Check PostgreSQL `email_otp_tokens` AND `neon_auth.verification` directly
  //    (accepts ANY unexpired 6-digit code sent to this email in the last 20 minutes!)
  if (db) {
    try {
      const archiveRes = await db.execute(
        sql`SELECT id, otp_hash, attempts, expires_at
            FROM email_otp_tokens
            WHERE email = ${email}
            ORDER BY created_at DESC`
      );
      const archiveRows = extractRows(archiveRes);

      let matched = false;
      let anyUnexpired = false;

      for (const r of archiveRows) {
        const expMs = new Date(String(r.expires_at)).getTime();
        const attempts = Number(r.attempts || 0);
        if (expMs <= Date.now() || attempts >= 10) continue;
        anyUnexpired = true;
        const storedHash = String(r.otp_hash || "").trim();
        if (storedHash && safeEqualStrings(storedHash, candidateHash)) {
          matched = true;
          break;
        }
      }

      // Also check live `neon_auth.verification` rows (covers codes sent right before table bootstrap)
      if (!matched && isNeonCloud) {
        const identifier = `sign-in-otp-${email}`;
        const neonRes = await db.execute(
          sql`SELECT id, value, "expiresAt"
              FROM neon_auth.verification
              WHERE identifier = ${identifier}
              ORDER BY "createdAt" DESC`
        );
        const neonRows = extractRows(neonRes);
        for (const nr of neonRows) {
          const expMs = new Date(String(nr.expiresAt)).getTime();
          if (expMs <= Date.now()) continue;
          anyUnexpired = true;
          const rawVal = String(nr.value || "");
          const [hashPart, attemptsStr] = rawVal.split(":");
          if (Number(attemptsStr || 0) >= 10) continue;
          if (
            hashPart &&
            (safeEqualStrings(hashPart, candidateHash) || safeEqualStrings(hashPart, otp))
          ) {
            matched = true;
            break;
          }
        }
      }

      if (matched) {
        // Consume all pending OTP tokens for this email so codes are strictly single-use
        await db
          .execute(sql`DELETE FROM email_otp_tokens WHERE email = ${email}`)
          .catch(() => undefined);
        if (isNeonCloud) {
          const identifier = `sign-in-otp-${email}`;
          await db
            .execute(
              sql`DELETE FROM neon_auth.verification WHERE identifier = ${identifier}`
            )
            .catch(() => undefined);
        }
        localFallbackOtps.delete(email);
        return { ok: true };
      }

      if (archiveRows.length > 0 || isNeonCloud) {
        await db
          .execute(
            sql`UPDATE email_otp_tokens SET attempts = attempts + 1 WHERE email = ${email}`
          )
          .catch(() => undefined);

        if (!anyUnexpired && archiveRows.length > 0) {
          return {
            ok: false,
            error:
              "That verification code has expired. Tap 'Resend verification code' below for a fresh 6-digit code.",
          };
        }
      }
    } catch {
      // Fall through to HTTP / in-memory check
    }
  }

  // 2. Check in-memory fallback store (local dev without DB)
  const localRecord = localFallbackOtps.get(email);
  if (localRecord) {
    if (Date.now() > localRecord.expiresAt) {
      localFallbackOtps.delete(email);
      return {
        ok: false,
        error: "Verification code expired. Please tap 'Resend verification code'.",
      };
    }
    localRecord.attempts += 1;
    if (localRecord.attempts > 8) {
      localFallbackOtps.delete(email);
      return {
        ok: false,
        error: "Too many incorrect attempts. Please request a new code.",
      };
    }
    if (localRecord.hashes.some((h) => safeEqualStrings(h, candidateHash))) {
      localFallbackOtps.delete(email);
      return { ok: true };
    }
  }

  // 3. Fallback to Managed Neon Auth HTTP check
  const neonAuthUrl = resolveNeonAuthBaseUrl();
  if (neonAuthUrl) {
    try {
      const res = await fetch(`${neonAuthUrl}/email-otp/check-verification-otp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          email,
          type: "sign-in",
          otp,
        }),
      });
      if (res.ok) {
        fetch(`${neonAuthUrl}/sign-in/email-otp`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
          },
          body: JSON.stringify({ email, otp }),
        }).catch(() => undefined);
        return { ok: true };
      }
    } catch {
      return { ok: false, error: "Could not verify code right now. Please try again." };
    }
  }

  return {
    ok: false,
    error:
      "That code didn't match or expired. If Gmail grouped multiple emails together, check the newest email at the bottom or tap 'Resend verification code'.",
  };
}
