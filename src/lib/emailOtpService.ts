import crypto from "crypto";
import { resolveNeonAuthBaseUrl, verifyEmailDomainExists } from "@/lib/emailValidator";

const recentSendTimestamps = new Map<string, number>();
const localFallbackOtps = new Map<string, { hash: string; expiresAt: number; attempts: number }>();

function hashOtp(email: string, otp: string): string {
  const secret = process.env.AUTH_SECRET || "examvision-ai-otp-secret-2026";
  return crypto.createHmac("sha256", secret).update(`${email}:${otp}`).digest("hex");
}

export interface SendOtpOutcome {
  ok: boolean;
  email: string;
  error?: string;
  cooldownSeconds?: number;
}

/**
 * Validates that the email domain exists (DNS MX check + disposable block),
 * then sends a real 6-digit verification code to the user's inbox.
 */
export async function sendEmailVerificationOtp(rawEmail: string): Promise<SendOtpOutcome> {
  const check = await verifyEmailDomainExists(rawEmail);
  if (!check.valid) {
    return { ok: false, email: check.normalizedEmail, error: check.error };
  }
  const email = check.normalizedEmail;

  const now = Date.now();
  const lastSent = recentSendTimestamps.get(email) || 0;
  if (now - lastSent < 25_000) {
    const wait = Math.ceil((25_000 - (now - lastSent)) / 1000);
    return {
      ok: false,
      email,
      cooldownSeconds: wait,
      error: `A code was just sent. Please check your inbox (or wait ${wait}s to resend).`,
    };
  }

  // 1. Custom Resend API if configured
  const resendKey = (process.env.RESEND_API_KEY || "").trim();
  if (resendKey) {
    const code = String(crypto.randomInt(100000, 999999));
    const fromAddr =
      (process.env.EMAIL_FROM || "ExamVision AI <onboarding@resend.dev>").trim();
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
          <p style="color:#64748b;font-size:12px">This code expires in 10 minutes. If you did not request this, you can safely ignore this email.</p>
        </div>`,
      }),
    });
    if (res.ok) {
      localFallbackOtps.set(email, {
        hash: hashOtp(email, code),
        expiresAt: now + 10 * 60 * 1000,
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
  const otp = (rawOtp || "").replace(/\s+/g, "");

  if (!/^\d{6}$/.test(otp)) {
    return { ok: false, error: "Please enter the 6-digit verification code sent to your email." };
  }

  // 1. Check custom Resend OTP store if used
  const localRecord = localFallbackOtps.get(email);
  if (localRecord) {
    if (Date.now() > localRecord.expiresAt) {
      localFallbackOtps.delete(email);
      return { ok: false, error: "Verification code expired. Please request a new code." };
    }
    localRecord.attempts += 1;
    if (localRecord.attempts > 5) {
      localFallbackOtps.delete(email);
      return { ok: false, error: "Too many incorrect attempts. Please request a new code." };
    }
    if (localRecord.hash === hashOtp(email, otp)) {
      localFallbackOtps.delete(email);
      return { ok: true };
    }
    return { ok: false, error: "Incorrect verification code. Please check your inbox and try again." };
  }

  // 2. Check Managed Neon Auth OTP (matches type "sign-in" used during send)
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
        // Consume the single-use OTP so it cannot be reused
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
      const errBody = await res.json().catch(() => ({}));
      const msg = String(errBody?.message || errBody?.error || "");
      if (/expir/i.test(msg)) {
        return { ok: false, error: "Verification code expired. Please tap 'Resend code'." };
      }
      return {
        ok: false,
        error: "Invalid verification code. Please check the 6-digit code sent to your email.",
      };
    } catch {
      return { ok: false, error: "Could not verify code right now. Please try again." };
    }
  }

  return { ok: false, error: "Email verification service is unavailable." };
}
