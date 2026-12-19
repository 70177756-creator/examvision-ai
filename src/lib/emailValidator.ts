import dns from "dns";

const EMAIL_SYNTAX_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const DISPOSABLE_OR_FAKE_DOMAINS = new Set([
  "example.com",
  "example.org",
  "example.net",
  "test.com",
  "mailinator.com",
  "tempmail.com",
  "temp-mail.org",
  "10minutemail.com",
  "guerrillamail.com",
  "guerrillamailblock.com",
  "sharklasers.com",
  "yopmail.com",
  "yopmail.fr",
  "yopmail.net",
  "trashmail.com",
  "dispostable.com",
  "maildrop.cc",
  "fakeinbox.com",
  "getnada.com",
  "throwawaymail.com",
  "mohmal.com",
  "mailnesia.com",
  "mintemail.com",
  "discard.email",
]);

const COMMON_DOMAIN_TYPOS: Record<string, string> = {
  "gmial.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gnail.com": "gmail.com",
  "gmai.com": "gmail.com",
  "gmail.co": "gmail.com",
  "gmail.con": "gmail.com",
  "yaho.com": "yahoo.com",
  "yahooo.com": "yahoo.com",
  "yahoo.con": "yahoo.com",
  "outlok.com": "outlook.com",
  "outllok.com": "outlook.com",
  "hotmial.com": "hotmail.com",
  "hotmai.com": "hotmail.com",
  "iclod.com": "icloud.com",
};

export interface EmailExistenceResult {
  valid: boolean;
  normalizedEmail: string;
  error?: string;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("DNS_TIMEOUT")), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Verifies that an email address is syntactically valid, not a disposable/typo address,
 * and belongs to a real domain with active DNS mail servers (MX records).
 */
export async function verifyEmailDomainExists(rawEmail: string): Promise<EmailExistenceResult> {
  const email = (rawEmail || "").trim().toLowerCase();

  if (!email || !EMAIL_SYNTAX_RE.test(email)) {
    return {
      valid: false,
      normalizedEmail: email,
      error: "Please enter a valid email address (for example, name@gmail.com).",
    };
  }

  const atIdx = email.lastIndexOf("@");
  const domain = email.slice(atIdx + 1);

  if (COMMON_DOMAIN_TYPOS[domain]) {
    const suggested = `${email.slice(0, atIdx)}@${COMMON_DOMAIN_TYPOS[domain]}`;
    return {
      valid: false,
      normalizedEmail: email,
      error: `That domain looks misspelled — did you mean ${suggested}?`,
    };
  }

  if (DISPOSABLE_OR_FAKE_DOMAINS.has(domain)) {
    return {
      valid: false,
      normalizedEmail: email,
      error:
        "Temporary or disposable email addresses are not allowed. Please use your real personal or school email.",
    };
  }

  try {
    const mxRecords = await withTimeout(dns.promises.resolveMx(domain), 4500);
    const usableMx = (mxRecords || []).filter(
      (r) => r && r.exchange && r.exchange !== "." && r.exchange.trim().length > 0
    );
    if (usableMx.length > 0) {
      return { valid: true, normalizedEmail: email };
    }
    return {
      valid: false,
      normalizedEmail: email,
      error: `The domain "${domain}" does not accept emails (Null MX record). Please enter an active email address.`,
    };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || "";
    if (code === "ENOTFOUND" || code === "ENODATA" || code === "EREFUSED") {
      // RFC 5321 fallback: check if domain at least has an A record when ENODATA
      if (code === "ENODATA") {
        try {
          const aRecords = await withTimeout(dns.promises.resolve4(domain), 2500);
          if (aRecords && aRecords.length > 0) {
            return { valid: true, normalizedEmail: email };
          }
        } catch {
          // Domain cannot receive mail
        }
      }
      return {
        valid: false,
        normalizedEmail: email,
        error: `We couldn't find an email server for "${domain}". Please check your email address for typos.`,
      };
    }
    // If transient DNS timeout on serverless resolver, allow OTP step to verify real inbox ownership
    return { valid: true, normalizedEmail: email };
  }
}

/**
 * Resolves the managed Neon Auth URL from explicit or integration settings
 * or derives it automatically from the active Neon PostgreSQL URL so both local and Vercel work seamlessly.
 */
export function resolveNeonAuthBaseUrl(): string {
  const direct = (
    process.env.NEON_AUTH_BASE_URL ||
    process.env.EXAMVISION_DB_NEON_AUTH_BASE_URL ||
    process.env.EXAMVISION_DB_NEON_AUTH_URL ||
    ""
  )
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/\/+$/, "");

  if (direct) return direct;

  const dbCandidates = [
    process.env.EXAMVISION_DB_DATABASE_URL,
    process.env.EXAMVISION_DB_POSTGRES_URL,
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
  ];
  for (const raw of dbCandidates) {
    const clean = (raw || "").trim().replace(/^["']|["']$/g, "");
    if (!clean.includes(".neon.tech")) continue;
    try {
      const parsed = new URL(clean);
      // e.g. ep-blue-forest-bc1zcswd-pooler.c-16.us-east-1.aws.neon.tech -> ep-blue-forest-bc1zcswd.neonauth.c-16.us-east-1.aws.neon.tech
      const dotIdx = parsed.hostname.indexOf(".");
      if (dotIdx > 0) {
        const endpoint = parsed.hostname.slice(0, dotIdx).replace(/-pooler$/, "");
        const rest = parsed.hostname.slice(dotIdx + 1);
        const dbName = parsed.pathname.replace(/^\/+/, "").split("/")[0] || "neondb";
        return `https://${endpoint}.neonauth.${rest}/${dbName}/auth`;
      }
    } catch {
      // ignore
    }
  }

  return "";
}
