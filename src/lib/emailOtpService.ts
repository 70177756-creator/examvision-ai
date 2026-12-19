import crypto from "crypto";
import { sql } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { resolveNeonAuthBaseUrl, verifyEmailDomainExists } from "@/lib/emailValidator";

/**
 * Matches Better-Auth / Neon Auth's exact SHA-256 base64url OTP hashing format.
 */
function sha256Base64Url(otp: string): string {
  return crypto.createHash("sha256").update(otp).digest("base64url");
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

export async function sendEmailVerificationOtp(rawEmail: string, origin: string): Promise<SendOtpOutcome> {
  const check = await verifyEmailDomainExists(rawEmail);
  if (!check.valid) {
    return { ok: false, email: check.normalizedEmail, error: check.error };
  }
  const email = check.normalizedEmail;
  const now = Date.now();

  const { db } = await getDbConnection();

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
      throw new Error("Verification unavailable");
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
          );
      }
      return { ok: true, email };
    }
  }

  // 2. Managed Neon Auth Shared Email Service (uses type "sign-in" so brand-new emails receive a real 6-digit OTP)
  const neonAuthUrl = resolveNeonAuthBaseUrl();
  if (!resendKey && neonAuthUrl) {
    try {
      const res = await fetch(`${neonAuthUrl}/email-otp/send-verification-otp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
        },
        body: JSON.stringify({
          email,
          type: "sign-in",
        }),
      });

      if (res.ok) {
        return { ok: true, email };
      }

      return { ok: false, email, error: "Could not send verification email right now. Please try again.",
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
  rawOtp: string,
  origin: string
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


  if (!db) throw new Error("Unavailable");
  // One atomic claim, even when two functions verify the same code.
  const consumed = await db.execute(sql`
    DELETE FROM email_otp_tokens WHERE email = ${email} AND otp_hash = ${candidateHash}
      AND expires_at > now() AND attempts < 10 RETURNING id`);
  if (consumed.rows.length) return { ok: true };
  await db.execute(sql`UPDATE email_otp_tokens SET attempts = attempts + 1
    WHERE email = ${email} AND expires_at > now() AND attempts < 10`);
  const base = resolveNeonAuthBaseUrl();
  if (base && isNeonCloud && !process.env.RESEND_API_KEY) {
    const res = await fetch(base + "/sign-in/email-otp", {
      method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ email, otp }),
    });
    if (res.ok && (await res.json()).user?.email?.toLowerCase() === email) return { ok: true };
  }
  return { ok: false, error: "Invalid or expired verification code." };
}
