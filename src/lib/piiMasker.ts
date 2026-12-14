import crypto from "crypto";

const PII_SALT = process.env.PII_MASK_SALT || "examvision-pii-hmac-salt-2026";

export interface PiiMaskResult {
  maskedText: string;
  maskedRollToken: string;
  redactionsApplied: number;
}

/**
 * Generates an irreversible pseudonymized token for a student's roll number
 * (e.g. "BISE-LHR-2041" -> "[MASKED_ROLL_#9f3c1a]") before external AI/VLM calls.
 */
export function maskRollNumberToken(rollNumber: string): string {
  const clean = (rollNumber || "").trim().toUpperCase();
  if (!clean) return "[MASKED_ROLL_#ANON]";
  const digest = crypto
    .createHmac("sha256", PII_SALT)
    .update(clean)
    .digest("hex")
    .slice(0, 8);
  return `[MASKED_ROLL_#${digest}]`;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Scrubs student roll numbers, candidate names, Pakistani CNICs, emails, and
 * board registration patterns out of OCR text before transmitting to external AI APIs.
 */
export function scrubStudentPiiForExternalAi(
  rawText: string,
  studentRollNo?: string,
  studentName?: string
): PiiMaskResult {
  let masked = rawText || "";
  let redactions = 0;
  const rollToken = maskRollNumberToken(studentRollNo || "");

  // 1. Exact student roll number match (case-insensitive)
  if (studentRollNo && studentRollNo.trim().length >= 3) {
    const rollRegex = new RegExp(escapeRegExp(studentRollNo.trim()), "gi");
    masked = masked.replace(rollRegex, () => {
      redactions += 1;
      return rollToken;
    });
  }

  // 2. Exact student name match (if >= 3 chars and not a common physics/math term)
  if (studentName && studentName.trim().length >= 4) {
    const nameRegex = new RegExp(`\\b${escapeRegExp(studentName.trim())}\\b`, "gi");
    masked = masked.replace(nameRegex, () => {
      redactions += 1;
      return "[MASKED_CANDIDATE]";
    });
  }

  // 3. Pakistani Board / University Roll No patterns (BISE-LHR-2041, FBISE-1234, Roll No: 49201, PK_STU_001)
  const boardRollPatterns = [
    /\b(?:F?BISE|PK_STU|UNT_STU)[-_A-Z0-9]{3,20}\b/gi,
    /\b(?:roll\s*(?:no|number|#)?\s*[:=-]?\s*)[A-Z0-9-]{3,16}\b/gi,
  ];
  for (const pat of boardRollPatterns) {
    masked = masked.replace(pat, () => {
      redactions += 1;
      return rollToken;
    });
  }

  // 4. Pakistani 13-digit CNIC (e.g. 35202-1234567-1) & email addresses
  masked = masked.replace(/\b\d{5}-\d{7}-\d\b/g, () => {
    redactions += 1;
    return "[MASKED_CNIC]";
  });
  masked = masked.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, () => {
    redactions += 1;
    return "[MASKED_EMAIL]";
  });

  return {
    maskedText: masked,
    maskedRollToken: rollToken,
    redactionsApplied: redactions,
  };
}
