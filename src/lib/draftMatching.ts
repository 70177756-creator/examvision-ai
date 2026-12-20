import { teacherText } from "./teacherText";
import {
  version,
  type DraftData,
  type Question,
  type RubricEdit,
  type Solution,
  type SourcePage,
} from "./draftContracts";

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667,
    h1 = 0xbb67ae85,
    h2 = 0x3c6ef372,
    h3 = 0xa54ff53a,
    h4 = 0x510e527f,
    h5 = 0x9b05688c,
    h6 = 0x1f83d9ab,
    h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0,
      b = h1,
      c = h2,
      d = h3,
      e = h4,
      f = h5,
      g = h6,
      h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, "0"))
    .join("");
}

export function stableId(seed: string) {
  const h = sha256Hex(seed);
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "8" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}

const normalize = (s: string | null | undefined) =>
  s?.normalize("NFKC").trim().toLowerCase() ?? "";

export interface ParsedDesignator {
  canonicalSection: string;
  qNum: string;
  subNum: string;
  explicitHeadingNum: string;
  strictKey: string | null;
  numberKey: string | null;
}

/**
 * Extracts normalized section, question number, subpart, and explicit heading number.
 * Strips question-heading noise (e.g. "Question 1", "Q1 - MCQs (4 marks)") out of sectionId
 * while preserving genuine exam sections ("Section A", "Part II", "Group B").
 */
export function parseDesignator(item: {
  sectionId: string | null;
  questionNumber: string | null;
  subQuestionNumber: string | null;
  evidence?: string | null;
}): ParsedDesignator {
  const rawSec = normalize(item.sectionId);
  let canonicalSection = "";
  let headingQNum = "";
  let headingSub = "";

  const stripZeros = (d: string) =>
    /^\d+$/.test(d) ? String(Number.parseInt(d, 10)) : d;

  if (rawSec) {
    const qHeading = /^(?:question|q|sol(?:ution)?|ans(?:wer)?)\s*\.?\s*(\d+)(?:\s*[.(]\s*([a-z\d]+)\)?)?(?:\b|[\s\-:.)])/i.exec(
      rawSec,
    );
    if (qHeading) {
      headingQNum = stripZeros(qHeading[1]);
      headingSub = qHeading[2] ?? "";
      canonicalSection = "";
    } else {
      const trueSec = /^(?:section|part|group|block)\s+([a-z0-9ivx]+)\b/i.exec(rawSec);
      if (trueSec) {
        canonicalSection = trueSec[1].toLowerCase();
      } else if (/^(?:[a-f]|i|ii|iii|iv|v|vi)$/i.test(rawSec)) {
        canonicalSection = rawSec.toLowerCase();
      }
    }
  }

  const rawNum = normalize(item.questionNumber).replace(
    /^(?:question|q|sol(?:ution)?|ans(?:wer)?)\s*\.?\s*/,
    "",
  );
  const parsedNum = /^(\d+)(?:\s*[.(]\s*([\p{L}\d]+)\)?)?[.:]?$/u.exec(rawNum);
  const rawSub = normalize(item.subQuestionNumber)
    .replace(/^[.(]+|[.)]+$/g, "")
    .trim();

  if (rawNum && (!parsedNum || (parsedNum[2] && rawSub && parsedNum[2] !== rawSub))) {
    return {
      canonicalSection,
      qNum: "",
      subNum: rawSub,
      explicitHeadingNum: headingQNum,
      strictKey: null,
      numberKey: null,
    };
  }

  const qNum = stripZeros(parsedNum?.[1] ?? headingQNum ?? "");
  const subNum = rawSub || parsedNum?.[2] || headingSub || "";

  let explicitHeadingNum = headingQNum;
  if (!explicitHeadingNum && item.evidence) {
    const evMatch = /^(?:question|q|sol(?:ution)?|ans(?:wer)?)\s*\.?\s*(\d+)\b/i.exec(
      normalize(item.evidence),
    );
    if (evMatch) explicitHeadingNum = stripZeros(evMatch[1]);
  }

  if (!qNum) {
    return {
      canonicalSection,
      qNum: "",
      subNum,
      explicitHeadingNum,
      strictKey: null,
      numberKey: null,
    };
  }

  return {
    canonicalSection,
    qNum,
    subNum,
    explicitHeadingNum,
    strictKey: JSON.stringify([canonicalSection, qNum, subNum]),
    numberKey: JSON.stringify([qNum, subNum]),
  };
}

function key(item: Question | Solution) {
  return parseDesignator(item).strictKey;
}

function source(p: SourcePage, evidence: string | null) {
  return {
    role: p.role,
    page: p.page,
    filePage: p.filePage,
    fileId: p.fileId,
    evidence,
    model: p.extractionModelId,
  };
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "when",
  "what",
  "which",
  "where",
  "show",
  "write",
  "state",
  "define",
  "calculate",
  "marks",
  "mark",
  "question",
  "answer",
  "one",
  "each",
  "using",
]);

function tokenSet(text: string): Set<string> {
  const tokens = normalize(text)
    .replace(/[^\p{L}\p{N}_]+/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  return new Set(tokens);
}

function computeTextSimilarity(q: Question, s: Solution): number {
  const qTokens = tokenSet(
    [q.questionText ?? "", q.sectionId ?? "", ...q.equations, ...q.options].join(" "),
  );
  const sTokens = tokenSet(
    [
      s.officialAnswer ?? "",
      s.sectionId ?? "",
      ...s.solutionSteps,
      ...s.criteria.map((c) => c.description),
    ].join(" "),
  );
  if (qTokens.size < 2 || sTokens.size < 2) return 0;
  let overlap = 0;
  for (const t of qTokens) {
    if (sTokens.has(t)) overlap++;
  }
  const denom = Math.min(qTokens.size, Math.max(3, Math.ceil(sTokens.size * 0.6)));
  return Math.min(1, overlap / Math.max(1, denom));
}

type CollectedGroup<T extends Question | Solution> = {
  id: string;
  item: T;
  refs: ReturnType<typeof source>[];
  warnings: string[];
  itemUncertain: boolean;
  constituentIds?: string[];
};

function collect<T extends Question | Solution>(
  pages: SourcePage[],
  role: SourcePage["role"],
): CollectedGroup<T>[] {
  const groups: CollectedGroup<T>[] = [];
  for (const p of pages.filter((p) => p.role === role && p.extracted)) {
    for (const [index, raw] of p.extracted!.items.entries()) {
      const part = structuredClone(raw) as T;
      const warnings = p.extracted!.warnings.length
        ? ["Check warnings on " + role + " page " + p.page]
        : [];
      const hasSecurityWarning = p.extracted!.warnings.some((w) =>
        /embedded instruction/i.test(w),
      );
      const itemUncertain = Boolean(
        part.uncertain || p.extracted!.unreadable || hasSecurityWarning,
      );
      if (itemUncertain) warnings.push("Uncertain or unreadable content");
      if (!part.evidence) warnings.push("Missing source evidence");
      const previous = groups.at(-1);
      if (
        part.continuation &&
        index === 0 &&
        previous &&
        previous.refs.at(-1)?.page === p.page - 1 &&
        key(part) &&
        key(part) === key(previous.item)
      ) {
        const first = previous.item;
        previous.refs.push(source(p, part.evidence));
        previous.warnings.push(...warnings);
        previous.itemUncertain = previous.itemUncertain || itemUncertain;
        if ("questionText" in first && "questionText" in part) {
          first.questionText = [first.questionText, part.questionText]
            .filter(Boolean)
            .join("\n");
          for (const field of [
            "options",
            "equations",
            "tables",
            "diagrams",
          ] as const)
            first[field].push(...part[field]);
          if (
            first.maxMarks !== null &&
            part.maxMarks !== null &&
            first.maxMarks !== part.maxMarks
          )
            previous.warnings.push("Conflicting marks across pages");
          first.maxMarks ??= part.maxMarks;
          first.optionalGroup ??= part.optionalGroup;
        } else if ("officialAnswer" in first && "officialAnswer" in part) {
          first.officialAnswer = [first.officialAnswer, part.officialAnswer]
            .filter(Boolean)
            .join("\n");
          first.solutionSteps.push(...part.solutionSteps);
          first.criteria.push(...part.criteria);
        }
        continue;
      }
      if (part.continuation) warnings.push("Unresolved continuation");
      groups.push({
        id: stableId(p.id + ":" + index),
        item: part,
        refs: [source(p, part.evidence)],
        warnings,
        itemUncertain,
      });
    }
  }
  return groups;
}

/**
 * When a question paper has a single parent question Q_N (with no sub-questions for Q_N on the paper),
 * while the official solution extracted multiple sub-items Q_N(a), Q_N(b), ...,
 * consolidate those child solution items into one parent-aligned solution group so
 * Q_N matches cleanly and none of Q_N(a)..Q_N(d) are falsely marked unused.
 */
function consolidateChildSolutionsForParentQuestions(
  papers: CollectedGroup<Question>[],
  rawSolutions: CollectedGroup<Solution>[],
): CollectedGroup<Solution>[] {
  const paperDesignators = papers.map((p) => parseDesignator(p.item));
  const parentOnlyNums = new Set<string>();
  for (const pd of paperDesignators) {
    if (!pd.qNum || pd.subNum) continue;
    const hasSubSiblingsOnPaper = paperDesignators.some(
      (other) => other.qNum === pd.qNum && Boolean(other.subNum),
    );
    if (!hasSubSiblingsOnPaper) parentOnlyNums.add(pd.qNum);
  }
  if (!parentOnlyNums.size) return rawSolutions;

  const result: CollectedGroup<Solution>[] = [];
  const consumed = new Set<string>();

  for (let i = 0; i < rawSolutions.length; i++) {
    const sol = rawSolutions[i];
    if (consumed.has(sol.id)) continue;
    const sd = parseDesignator(sol.item);
    if (
      sd.qNum &&
      sd.subNum &&
      parentOnlyNums.has(sd.qNum) &&
      !rawSolutions.some((other) => {
        const od = parseDesignator(other.item);
        return od.qNum === sd.qNum && !od.subNum;
      })
    ) {
      const siblings = rawSolutions.filter((other) => {
        const od = parseDesignator(other.item);
        return (
          od.qNum === sd.qNum &&
          Boolean(od.subNum) &&
          (!sd.canonicalSection ||
            !od.canonicalSection ||
            od.canonicalSection === sd.canonicalSection)
        );
      });
      if (siblings.length > 1) {
        for (const sib of siblings) consumed.add(sib.id);
        const answerLines = siblings
          .map((sib) => {
            const sub = parseDesignator(sib.item).subNum;
            const ans = sib.item.officialAnswer?.trim() ?? "";
            if (!ans) return "";
            return ans.startsWith(`(${sub})`) || ans.toLowerCase().startsWith(`${sub}.`)
              ? ans
              : `(${sub}) ${ans}`;
          })
          .filter(Boolean);
        const combinedCriteria: Solution["criteria"] = [];
        for (const sib of siblings) {
          const sub = parseDesignator(sib.item).subNum;
          if (sib.item.criteria.length) {
            for (const c of sib.item.criteria) {
              const prefix =
                c.description.startsWith(`(${sub})`) ||
                c.description.toLowerCase().startsWith(`part (${sub})`)
                  ? ""
                  : `(${sub}) `;
              combinedCriteria.push({
                description: `${prefix}${c.description}`,
                marks: c.marks,
                partialRule: c.partialRule,
              });
            }
          } else if (sib.item.officialAnswer?.trim()) {
            combinedCriteria.push({
              description: `(${sub}) ${sib.item.officialAnswer.trim()}`,
              marks: null,
              partialRule: null,
            });
          }
        }
        const combinedSteps = siblings.flatMap((sib) => sib.item.solutionSteps);
        const combinedRefs = siblings.flatMap((sib) => sib.refs);
        const combinedWarnings = [...new Set(siblings.flatMap((sib) => sib.warnings))];
        result.push({
          id: siblings[0].id,
          constituentIds: siblings.map((sib) => sib.id),
          itemUncertain: siblings.some((sib) => sib.itemUncertain),
          refs: combinedRefs,
          warnings: combinedWarnings,
          item: {
            sectionId: siblings[0].item.sectionId,
            questionNumber: sd.qNum,
            subQuestionNumber: null,
            evidence: siblings[0].item.evidence,
            uncertain: siblings.some((sib) => sib.item.uncertain),
            continuation: false,
            officialAnswer: answerLines.join("\n") || null,
            solutionSteps: combinedSteps,
            criteria: combinedCriteria,
          },
        });
        continue;
      }
    }
    result.push(sol);
  }
  return result;
}

export type MatchDetailStatus =
  | "matched_complete"
  | "matched_incomplete"
  | "ambiguous"
  | "unmatched";

export interface MissingFieldHint {
  field: string;
  page: number | null;
  action: string;
}

export function assembleDraft(
  examDraftId: string,
  revision: number,
  data: DraftData,
) {
  const papers = collect<Question>(data.pages, "paper");
  const rawSolutions = collect<Solution>(data.pages, "solution");
  const solutions = consolidateChildSolutionsForParentQuestions(papers, rawSolutions);
  const used = new Set<string>();
  const extractionWarnings: string[] = [];
  const complete =
    (["paper", "solution"] as const).every((role) =>
      data.pages.some((p) => p.role === role),
    ) && data.pages.every((p) => p.state === "done");
  if (!complete)
    extractionWarnings.push(
      "Extraction incomplete. Matching waits for all pages.",
    );
  for (const p of data.pages) {
    if (p.extracted?.unreadable)
      extractionWarnings.push(p.role + " page " + p.page + " is unreadable");
    for (const warning of p.extracted?.warnings ?? [])
      extractionWarnings.push(p.role + " page " + p.page + ": " + warning);
  }
  if (!data.details.totalMarks)
    extractionWarnings.push("Confirm the examination total.");
  if (!papers.length) extractionWarnings.push("No questions extracted.");

  const reserved = new Set(
    Object.values(data.matches ?? {}).filter((v): v is string => Boolean(v)),
  );
  const paperDesignators = papers.map((p) => parseDesignator(p.item));
  const solutionDesignators = new Map(
    solutions.map((s) => [s.id, parseDesignator(s.item)]),
  );

  const questions = papers.map(
    ({ item: q, id, refs, warnings: baseWarnings, itemUncertain }, idx) => {
      const warnings = [...baseWarnings];
      const qDes = paperDesignators[idx];
      const duplicateOnPaper =
        Boolean(qDes.strictKey) &&
        paperDesignators.filter((d) => d.strictKey === qDes.strictKey).length > 1;

      const hasOverride = Object.prototype.hasOwnProperty.call(
        data.matches ?? {},
        id,
      );
      const overrideId = hasOverride ? data.matches![id] : undefined;

      // Score available unreserved, unused solutions through our 6-tier reliability cascade
      type RankedCandidate = {
        sol: CollectedGroup<Solution>;
        tier: number;
        confidence: number;
        evidence: string;
      };
      const ranked: RankedCandidate[] = [];

      for (const s of solutions) {
        if (used.has(s.id) || (reserved.has(s.id) && overrideId !== s.id)) continue;
        const sDes = solutionDesignators.get(s.id)!;

        // Tier 1: Exact canonical section + question number + subpart (both have explicit canonical section)
        if (
          qDes.qNum &&
          sDes.qNum &&
          qDes.canonicalSection &&
          sDes.canonicalSection &&
          qDes.strictKey === sDes.strictKey
        ) {
          ranked.push({
            sol: s,
            tier: 1,
            confidence: 0.99,
            evidence: `Section ${qDes.canonicalSection.toUpperCase()} Q${qDes.qNum}${qDes.subNum ? `(${qDes.subNum})` : ""} exact match`,
          });
          continue;
        }

        // Tier 2: Normalized question number + subpart (where section headers omitted or were question titles)
        if (
          qDes.qNum &&
          sDes.qNum &&
          qDes.numberKey === sDes.numberKey &&
          (!qDes.canonicalSection ||
            !sDes.canonicalSection ||
            qDes.canonicalSection === sDes.canonicalSection)
        ) {
          const consolidatedNote =
            s.constituentIds && s.constituentIds.length > 1
              ? ` (${s.constituentIds.length} subparts consolidated)`
              : "";
          ranked.push({
            sol: s,
            tier: 2,
            confidence: s.constituentIds ? 0.93 : 0.96,
            evidence: `Normalized Q${qDes.qNum}${qDes.subNum ? `(${qDes.subNum})` : ""} match${consolidatedNote}`,
          });
          continue;
        }

        // Tier 3: Explicit heading number match when subparts are absent
        if (
          qDes.qNum &&
          !qDes.subNum &&
          !sDes.subNum &&
          sDes.explicitHeadingNum === qDes.qNum &&
          (!sDes.qNum || sDes.qNum === qDes.qNum)
        ) {
          ranked.push({
            sol: s,
            tier: 3,
            confidence: 0.88,
            evidence: `Explicit solution heading Q${qDes.qNum} match`,
          });
          continue;
        }

        // Tier 4: Normalized content similarity ONLY when numbers do not conflict
        const numbersConflict =
          Boolean(qDes.qNum && sDes.qNum) &&
          (qDes.qNum !== sDes.qNum || qDes.subNum !== sDes.subNum);
        if (!numbersConflict) {
          const sim = computeTextSimilarity(q, s.item);
          if (sim >= 0.45) {
            ranked.push({
              sol: s,
              tier: 4,
              confidence: Number((0.55 + sim * 0.35).toFixed(2)),
              evidence: `Normalized content similarity (${Math.round(sim * 100)}%)`,
            });
          }
        }
      }

      ranked.sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        if (b.confidence !== a.confidence) return b.confidence - a.confidence;
        const pageDiffA = Math.abs((a.sol.refs[0]?.page ?? 1) - (refs[0]?.page ?? 1));
        const pageDiffB = Math.abs((b.sol.refs[0]?.page ?? 1) - (refs[0]?.page ?? 1));
        return pageDiffA - pageDiffB;
      });

      const top = ranked[0];
      const competingTop = top
        ? ranked.filter(
            (r) =>
              r.tier === top.tier &&
              Math.abs(r.confidence - top.confidence) < 0.04,
          )
        : [];
      const hasAmbiguousCompetition = competingTop.length > 1;

      const structurallyUncertain =
        !q.questionText ||
        itemUncertain ||
        duplicateOnPaper ||
        hasAmbiguousCompetition ||
        Boolean(top?.sol.itemUncertain) ||
        (top?.tier === 4 && top.confidence < 0.85);

      const hasUsableSolutionContent = (s?: CollectedGroup<Solution>) =>
        Boolean(
          s &&
            (s.item.officialAnswer?.trim() || s.item.criteria.length > 0),
        );

      const autoCandidate =
        complete &&
        !structurallyUncertain &&
        top &&
        top.tier <= 3 &&
        hasUsableSolutionContent(top.sol)
          ? top
          : undefined;

      let matched: CollectedGroup<Solution> | undefined;
      let matchConfidence = 0;
      let matchEvidence = "No matching solution found";

      if (hasOverride) {
        if (overrideId) {
          const manualSol = solutions.find((s) => s.id === overrideId);
          if (manualSol && !used.has(manualSol.id)) {
            matched = manualSol;
            matchConfidence = 1.0;
            matchEvidence = "Selected by teacher";
          }
        } else {
          matchEvidence = "Cleared by teacher";
        }
      } else if (autoCandidate) {
        matched = autoCandidate.sol;
        matchConfidence = autoCandidate.confidence;
        matchEvidence = autoCandidate.evidence;
      } else if (top) {
        matchConfidence = top.confidence;
        matchEvidence = hasAmbiguousCompetition
          ? `${competingTop.length} competing solutions at tier ${top.tier}`
          : itemUncertain || top.sol.itemUncertain
            ? "Uncertain OCR/extraction — confirm match manually"
            : top.evidence;
      }

      const matchingStatus: "pending" | "matched" | "ambiguous" | "missing" =
        !complete && !matched
          ? "pending"
          : matched
            ? "matched"
            : structurallyUncertain && (top || itemUncertain || duplicateOnPaper || !qDes.qNum)
              ? "ambiguous"
              : "missing";

      if (!matched) {
        warnings.push(
          duplicateOnPaper
            ? "Repeated question number"
            : "Solution " + matchingStatus,
        );
      } else {
        used.add(matched.id);
      }

      const solution = matched?.item;
      const synthesizedAnswer =
        solution?.officialAnswer?.trim() ||
        (solution?.solutionSteps.length
          ? solution.solutionSteps.join("\n")
          : "") ||
        null;

      const missingFields: MissingFieldHint[] = [];
      const qPage = refs[0]?.page ?? null;
      const sPage = matched?.refs[0]?.page ?? null;

      if (!q.questionText?.trim()) {
        warnings.push("Missing question text");
        missingFields.push({
          field: "Question text",
          page: qPage,
          action: "Transcribe question text from question paper",
        });
      }
      if (q.questionType === "UNKNOWN") {
        warnings.push("Uncertain question type");
        missingFields.push({
          field: "Question type",
          page: qPage,
          action: "Choose the question type",
        });
      }

      const criteria = solution?.criteria ?? [];
      const explicitCriteriaSum =
        criteria.length > 0 && criteria.every((c) => c.marks !== null && c.marks > 0)
          ? Number(criteria.reduce((n, c) => n + (c.marks ?? 0), 0).toFixed(3))
          : null;
      const effectiveMaxMarks = q.maxMarks ?? explicitCriteriaSum;

      if (effectiveMaxMarks === null) {
        warnings.push("Missing maximum marks");
        missingFields.push({
          field: "Maximum marks",
          page: qPage,
          action: "Enter printed maximum marks for this question",
        });
      }
      if (q.optionalGroup) warnings.push("Check optional group and total");

      if (!matched) {
        missingFields.push({
          field: "Matched solution",
          page: sPage,
          action:
            matchingStatus === "ambiguous"
              ? "Resolve ambiguous solution candidate in Match solution"
              : "Select a matching solution or verify a typed official answer",
        });
      } else if (!synthesizedAnswer) {
        warnings.push("Missing official answer");
        missingFields.push({
          field: "Official answer",
          page: sPage,
          action: "Enter the official answer from solution page " + (sPage ?? "?"),
        });
      }

      const proposedCriteria: Array<{
        description: string;
        marks: number | null;
        partialRule: string | null;
        origin: "official" | "proposed";
        approved: boolean;
      }> = criteria.map((c) => ({
        ...c,
        origin: "official",
        approved: false,
      }));

      if (solution && !criteria.length) {
        warnings.push("No allocation supplied. Proposed checklist only.");
        const fallbackLines = solution.solutionSteps.filter((step) => teacherText(step).trim() !== teacherText(synthesizedAnswer).trim());
        for (const description of fallbackLines) {
          proposedCriteria.push({
            description,
            marks: null,
            partialRule: null,
            origin: "proposed",
            approved: false,
          });
        }
        if (proposedCriteria.some((c) => c.marks === null)) {
          missingFields.push({
            field: "Criterion marks",
            page: sPage,
            action: "Assign marks to each criterion so they sum to maximum marks",
          });
        }
      }

      if (proposedCriteria.some((c) => !c.partialRule)) {
        warnings.push("No explicit partial credit rule");
      }

      const allocatedSum = proposedCriteria.reduce(
        (n, c) => n + (c.marks ?? 0),
        0,
      );
      if (
        proposedCriteria.some((c) => c.marks === null) ||
        (proposedCriteria.length > 0 &&
          effectiveMaxMarks !== null &&
          Math.abs(allocatedSum - effectiveMaxMarks) > 1e-6)
      ) {
        warnings.push("Check criterion allocation");
        if (!missingFields.some((m) => m.field === "Criterion marks")) {
          missingFields.push({
            field: "Criterion marks allocation",
            page: sPage,
            action: `Adjust criterion marks (${Number(allocatedSum.toFixed(3))}) to equal ${effectiveMaxMarks ?? "?"}`,
          });
        }
      }

      const matchDetailStatus: MatchDetailStatus =
        matchingStatus === "ambiguous"
          ? "ambiguous"
          : !matched
            ? "unmatched"
            : missingFields.length === 0
              ? "matched_complete"
              : "matched_incomplete";

      const matchedDes = matched ? solutionDesignators.get(matched.id) : undefined;

      return {
        ...q,
        maxMarks: effectiveMaxMarks,
        questionId: id,
        matchingSolutionId: matched?.id ?? null,
        matchedSolutionNumber: matchedDes
          ? `${matchedDes.qNum}${matchedDes.subNum ? `(${matchedDes.subNum})` : ""}` ||
            matched?.item.questionNumber ||
            "Matched"
          : null,
        canonicalSection: qDes.canonicalSection,
        canonicalSubpart: qDes.subNum,
        matchConfidence,
        matchEvidence,
        questionSourcePages: [...new Set(refs.map((r) => r.page))],
        solutionSourcePages: matched
          ? [...new Set(matched.refs.map((r) => r.page))]
          : [],
        missingFields,
        matchDetailStatus,
        officialAnswer: synthesizedAnswer,
        solutionSteps: solution?.solutionSteps ?? [],
        proposedCriteria,
        matchingStatus,
        reviewRequired: data.lifecycle !== "approved",
        extractionWarnings: warnings,
        sourcePageReferences: [...refs, ...(matched?.refs ?? [])],
        extractionModelId: refs[0]?.model,
        extractionVersion: version,
      };
    },
  );

  if (
    data.details.totalMarks &&
    Math.abs(
      questions.reduce((sum, q) => sum + (q.maxMarks ?? 0), 0) -
        data.details.totalMarks,
    ) > 1e-6
  )
    extractionWarnings.push("Question marks differ from the supplied total.");

  for (const q of data.rubric ?? [])
    if (q.manual && q.matchingSolutionId) used.add(q.matchingSolutionId);

  const unmatchedSolutions = solutions.filter((s) => !used.has(s.id));
  if (unmatchedSolutions.length)
    extractionWarnings.push(
      "Check unmatched solution entries: " + unmatchedSolutions.length,
    );

  return {
    examDraftId,
    revision,
    lifecycle: (data.lifecycle ?? "draft") as NonNullable<DraftData["lifecycle"]>,
    ...data,
    questions,
    solutions,
    unmatchedSolutions,
    extractionWarnings,
    reviewRequired: data.lifecycle !== "approved",
    extractionVersion: version,
    complete,
    active: data.lifecycle === "approved",
  };
}

export type DraftView = ReturnType<typeof assembleDraft> & {
  updatedAt?: string;
  readiness?: import("./rubricValidation").RubricReadiness;
};

const CANDIDATE_INCREMENTS = [1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.01, 0.001];

/**
 * Computes the largest clean positive marking increment that divides maxMarks
 * and every non-null criterion weight evenly (using integer milli-marks).
 */
export function inferMarkingIncrement(
  maxMarks: number | null,
  criterionWeights: (number | null)[],
  partialRules: (string | null | undefined)[] = [],
): number | null {
  if (maxMarks === null || !Number.isFinite(maxMarks) || maxMarks <= 0)
    return null;
  const partialDecimals: number[] = [];
  for (const rule of partialRules) {
    if (!rule) continue;
    for (const m of rule.matchAll(/\b(\d+\.\d+)\b/g)) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 0 && val <= maxMarks) {
        partialDecimals.push(val);
      }
    }
  }
  const values = [
    maxMarks,
    ...criterionWeights.filter((w): w is number => w !== null && w > 0),
    ...partialDecimals,
  ];
  const millis = values.map((v) => Math.round(v * 1000));
  for (const inc of CANDIDATE_INCREMENTS) {
    const step = Math.round(inc * 1000);
    if (millis.every((m) => m > 0 && m % step === 0)) return inc;
  }
  return 0.001;
}

function cleanMcqOptions(rawOptions: string[]): string[] {
  const cleaned = rawOptions
    .map((o) => o.trim().replace(/^[A-Da-d]\s*[.):\-]\s*/, "").trim())
    .filter(Boolean);
  return cleaned;
}

function detectSingleMcqKey(
  officialAnswer: string,
  options: string[],
): "A" | "B" | "C" | "D" | null {
  const trimmed = officialAnswer.trim();
  // Do NOT treat multi-part answers like "(a) B ... (b) C ..." as a single MCQ letter
  if (/\([a-d]\)\s*[A-D]\b.*\([b-e]\)\s*[A-D]\b/is.test(trimmed)) return null;
  const direct = /^(?:option\s+|answer\s*[:=-]?\s*)?([A-D])(?:\b|[.):\-\s])/i.exec(
    trimmed,
  );
  if (direct) {
    const letter = direct[1].toUpperCase() as "A" | "B" | "C" | "D";
    const idx = "ABCD".indexOf(letter);
    if (idx >= 0 && idx < options.length) return letter;
  }
  return null;
}

function extractExplicitUnits(texts: string[]): string[] {
  const joined = texts.join(" ");
  const units = new Set<string>();
  if (/%|\bpercentage\b/i.test(joined)) units.add("%");
  for (const m of joined.matchAll(/\b(kg·m\/s|N·s|m\/s\^2|m\/s|joules?|watts?|volts?|amperes?|ohms?|seconds?|meters?|Hz)\b/g)) {
    units.add(m[1]);
  }
  return [...units];
}

/**
 * Generates a source-grounded RubricEdit for one assembled question without
 * inventing answers, marks, criteria, tolerances, or partial-credit policies.
 */
export function buildRubricQuestionFromSource(
  d: Pick<DraftView, "edits" | "solutions">,
  source: DraftView["questions"][number],
): RubricEdit {
  const old = d.edits.find((e) => e.questionId === source.questionId);
  const rawAnswer = teacherText(old?.officialAnswer ?? source.officialAnswer).trim();
  const rawQuestionText = teacherText(old?.questionText ?? source.questionText).trim();

  let questionType = source.questionType;
  let options = (source.options ?? []).map(teacherText).filter(Boolean);
  let correctOption: "A" | "B" | "C" | "D" | null = null;
  let officialAnswer = rawAnswer;
  const solutionSteps = (source.solutionSteps ?? []).map(teacherText).filter(Boolean);

  if (questionType === "MCQ") {
    const multiPartSubItems =
      options.length > 4 ||
      /\(a\)[\s\S]+\(b\)/i.test(rawQuestionText) ||
      /\(a\)[\s\S]+\(b\)/i.test(rawAnswer) ||
      source.proposedCriteria.length > 1;
    const cleanedOpts = cleanMcqOptions(options);
    const singleKey =
      !multiPartSubItems &&
      cleanedOpts.length >= 2 &&
      cleanedOpts.length <= 4 &&
      new Set(cleanedOpts.map((o) => o.toLowerCase())).size === cleanedOpts.length
        ? detectSingleMcqKey(rawAnswer, cleanedOpts)
        : null;

    if (singleKey) {
      options = cleanedOpts;
      correctOption = singleKey;
      if (rawAnswer && rawAnswer.toUpperCase() !== singleKey && !solutionSteps.includes(rawAnswer)) {
        solutionSteps.unshift(rawAnswer);
      }
      officialAnswer = singleKey;
    } else if (multiPartSubItems) {
      // Multi-part objective block (e.g. Q1 (a)..(d) worth 4 marks): represent as
      // structured SHORT_ANSWER with its verbatim options embedded in questionText
      // so per-part criteria (1 mark each) validate and grade with exact partial credit.
      questionType = "SHORT_ANSWER";
      options = [];
      correctOption = null;
    }
  }

  const maxMarks = source.maxMarks ?? null;
  const increment = inferMarkingIncrement(
    maxMarks,
    source.proposedCriteria.map((c) => c.marks),
    source.proposedCriteria.map((c) => c.partialRule),
  );

  // De-duplicate identical criterion descriptions safely by adding index context if needed
  const seenDesc = new Map<string, number>();
  const explicitFormulas = (source.equations ?? []).filter((eq) =>
    /[=<>+\-*/]/.test(eq),
  );
  const explicitUnits = extractExplicitUnits([
    ...explicitFormulas,
    ...source.proposedCriteria.map((c) => c.description),
  ]);

  const criteria: RubricEdit["criteria"] = source.proposedCriteria.map((c, idx) => {
    const baseDesc = teacherText(c.description).trim();
    const normKey = baseDesc.toLowerCase().replace(/\s+/g, " ");
    const prevCount = seenDesc.get(normKey) ?? 0;
    seenDesc.set(normKey, prevCount + 1);
    const uniqueDesc =
      prevCount === 0 ? baseDesc : `${baseDesc} (part ${idx + 1})`;

    const cMarks = c.marks;
    const partialRule = teacherText(c.partialRule).trim();
    const hasExplicitPartial = Boolean(partialRule);
    // When no intermediate partial rule is printed for an atomic criterion,
    // allow [0, fullMarks] explicitly so validation does not demand invented partial conditions.
    const allowedScoreLevels =
      !hasExplicitPartial && cMarks !== null && cMarks > 0 ? [0, cMarks] : [];

    return {
      id: stableId(`${source.questionId}:crit:${idx}:${uniqueDesc}`),
      description: uniqueDesc,
      marks: cMarks,
      keywords: [],
      fullCreditRequirements: hasExplicitPartial
        ? `${uniqueDesc} (${partialRule})`
        : uniqueDesc,
      partialCreditConditions: hasExplicitPartial ? [partialRule] : [],
      alternatives: [],
      requiredFormulas: idx === 0 ? explicitFormulas.slice(0, 5) : [],
      requiredUnits: idx === 0 ? explicitUnits.slice(0, 5) : [],
      allowedScoreLevels,
      errorCarriedForward: "",
      exactWording: false,
    };
  });

  const allocated = criteria.reduce((s, c) => s + (c.marks ?? 0), 0);
  const marksExact =
    maxMarks !== null &&
    maxMarks > 0 &&
    criteria.length > 0 &&
    criteria.every((c) => c.marks !== null && c.marks > 0) &&
    Math.abs(allocated - maxMarks) < 1e-6;

  const cleanSection = source.canonicalSection
    ? `Section ${source.canonicalSection.toUpperCase()}`
    : "";
  const parsedQ = parseDesignator(source);

  const autoReady =
    source.matchDetailStatus === "matched_complete" &&
    Boolean(rawQuestionText) &&
    questionType !== "UNKNOWN" &&
    Boolean(officialAnswer) &&
    Boolean(source.matchingSolutionId) &&
    marksExact &&
    increment !== null;

  return {
    questionId: source.questionId,
    manual: false,
    reviewed: autoReady,
    manualAnswer: false,
    choose: 1,
    sectionId: cleanSection,
    questionNumber: parsedQ.qNum || (source.questionNumber ?? ""),
    subQuestionNumber: parsedQ.subNum || (source.subQuestionNumber ?? ""),
    questionText:
      source.questionType === "MCQ" &&
      questionType === "SHORT_ANSWER" &&
      (source.options?.length ?? 0) > 0 &&
      !rawQuestionText.includes(source.options[0])
        ? `${rawQuestionText}\n${source.options.join("\n")}`
        : rawQuestionText,
    questionType,
    maxMarks,
    officialAnswer,
    solutionSteps,
    increment,
    correctOption,
    acceptedAnswers: [],
    options,
    optionalGroup: source.optionalGroup ?? "",
    matchingSolutionId: source.matchingSolutionId ?? null,
    criteria,
  };
}

export function inferRequiredExamTotal(rubric: RubricEdit[]): number | null {
  if (!rubric.length) return null;
  const groups = new Map<string, { marks: number; choose: number; count: number }>();
  let total = 0;
  for (const q of rubric) {
    if (q.maxMarks === null || q.maxMarks <= 0) return null;
    const g = (q.optionalGroup ?? "").trim().toLowerCase();
    if (g) {
      const prev = groups.get(g) ?? { marks: q.maxMarks, choose: q.choose || 1, count: 0 };
      prev.count++;
      groups.set(g, prev);
    } else {
      total += q.maxMarks;
    }
  }
  for (const g of groups.values()) {
    total += g.choose * g.marks;
  }
  return total > 0 ? Number(total.toFixed(3)) : null;
}

export function generateDraftRubric(d: DraftView): {
  rubric: RubricEdit[];
  inferredTotalMarks: number | null;
} {
  const saved = d.rubric ?? [];
  const rubric: RubricEdit[] = [
    ...d.questions.map(
      (q) =>
        saved.find((r) => r.questionId === q.questionId) ??
        buildRubricQuestionFromSource(d, q),
    ),
    ...saved.filter((q) => q.manual),
  ];
  const inferredTotalMarks =
    d.details.totalMarks ?? inferRequiredExamTotal(rubric);
  return { rubric, inferredTotalMarks };
}
