import { z } from "zod";
import { and, eq, desc, sql } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { getDbConnection } from "@/db";
import { examDrafts as drafts, approvedRubrics } from "@/db/schema";
import type { AuthUser } from "./auth";
import { discardReference, readFile, storeReference } from "./blobStorage";
import {
  detailsSchema,
  editSchema,
  roleSchema,
  type DraftData,
  type SourcePage,
  rubricQuestionSchema,
} from "./draftContracts";
import {
  assembleDraft,
  buildRubricQuestionFromSource,
  generateDraftRubric,
} from "./draftMatching";
import { NvidiaApiError } from "./nvidiaClient";
import { extractReference } from "./referenceExtraction";
import { referencePdf } from "./referencePdf";
import { limit, positive, RequestError } from "./security";
import { pagesLimit, validateUpload } from "./uploads";
import { getRubricReadiness, validateRubric } from "./rubricValidation";

const ref = { id: z.uuid(), revision: z.int().nonnegative() };
const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), details: detailsSchema }),
  z.strictObject({
    ...ref,
    action: z.literal("typed"),
    text: z.string().trim().min(1).max(12000),
  }),
  z.strictObject({
    ...ref,
    action: z.literal("rubric"),
    rubric: z.array(rubricQuestionSchema).max(200),
    matches: z.record(z.uuid(), z.uuid().nullable()).optional(),
    reviewed: z.boolean().default(false),
    totalMarks: z.number().positive().max(100000).nullable().optional(),
  }),
  z.strictObject({ ...ref, action: z.literal("revise") }),
  z.strictObject({ ...ref, action: z.literal("rematch") }),
  z.strictObject({ ...ref, action: z.literal("archive") }),
  z.strictObject({ ...ref, action: z.literal("remove"), fileId: z.uuid() }),
  z.strictObject({ ...ref, action: z.literal("cleanup") }),
  z.strictObject({ ...ref, action: z.literal("validate") }),
  z.strictObject({
    ...ref,
    action: z.literal("approve"),
    confirm: z.literal(true),
  }),
  z.strictObject({
    ...ref,
    action: z.literal("match"),
    questionId: z.uuid(),
    solutionId: z.union([z.uuid(), z.literal("")]).nullable(),
  }),
  z.strictObject({ ...ref, action: z.literal("edit"), edit: editSchema }),
  z.strictObject({
    ...ref,
    action: z.literal("extract"),
    pageId: z.uuid(),
    retry: z.boolean().optional(),
  }),
]);
const upload = z.strictObject({
  ...ref,
  revision: z
    .string()
    .regex(/^\d{1,9}$/)
    .transform(Number),
  role: roleSchema,
  file: z.instanceof(File),
  replaceId: z.uuid().optional(),
  details: z.string().max(24000).optional(),
});
const owns = (owner: string, id: string) =>
  and(eq(drafts.ownerId, owner), eq(drafts.id, id));
async function load(owner: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw new RequestError();
  const { db } = await getDbConnection();
  const [row] = await db!.select().from(drafts).where(owns(owner, id));
  if (!row) throw new RequestError(404);
  return row;
}
type Row = typeof drafts.$inferSelect;
function view(row: Row) {
  const draft = assembleDraft(row.id, row.revision, row.data);
  return { ...draft, updatedAt: row.updatedAt.toISOString(), readiness: getRubricReadiness(draft) };
}
export async function readDrafts(owner: string, id: string | null) {
  if (id !== null) {
    const row = await load(owner, id);
    const { db } = await getDbConnection();
    const history = await db!
      .select({
        version: approvedRubrics.version,
        examId: approvedRubrics.examId,
        draftId: approvedRubrics.draftId,
        digest: approvedRubrics.digest,
        approvedAt: approvedRubrics.approvedAt,
      })
      .from(approvedRubrics)
      .where(
        and(
          eq(approvedRubrics.ownerId, owner),
          eq(approvedRubrics.seriesId, row.data.seriesId ?? row.id),
        ),
      )
      .orderBy(desc(approvedRubrics.version));
    return { ...view(row), history };
  }
  const { db } = await getDbConnection();
  return {
    limits: {
      bytes: positive("UPLOAD_BYTES", 3000000, 3000000),
      pages: pagesLimit(),
    },
    drafts: await db!
      .select({
        id: drafts.id,
        title: sql<string>`${drafts.data}->'details'->>'title'`,
        updatedAt: drafts.updatedAt,
        version: sql<number>`(${drafts.data}->>'rubricVersion')::integer`,
        lifecycle: sql<string>`${drafts.data}->>'lifecycle'`,
      })
      .from(drafts)
      .where(eq(drafts.ownerId, owner))
      .orderBy(desc(drafts.updatedAt)),
  };
}
// Compare-and-swap prevents a stale browser or late worker overwriting newer results.
async function save(row: Row) {
  if (row.data.lifecycle === "approved") throw new RequestError(409);
  const { db } = await getDbConnection();
  const [saved] = await db!
    .update(drafts)
    .set({ revision: row.revision + 1, data: row.data, updatedAt: new Date() })
    .where(and(owns(row.ownerId, row.id), eq(drafts.revision, row.revision)))
    .returning();
  if (!saved) throw new RequestError(409);
  return saved;
}
async function extract(
  user: AuthUser,
  row: Row,
  pageId: string,
  retry: boolean,
  deadline: number,
) {
  const pages = row.data.pages;
  const page = pages.find((p) => p.id === pageId);
  if (
    !page ||
    !pages.some((p) => p.role === "paper") ||
    !pages.some((p) => p.role === "solution")
  )
    throw new RequestError();
  const running = pages.find((p) => p.state === "running");
  if (running) {
    if (Date.now() - row.updatedAt.getTime() < 75000) return view(row);
    running.state = "failed";
    running.reason = "Interrupted. Delivery uncertain.";
    return view(await save(row));
  }
  if (
    page.state === "done" ||
    (page.state === "failed" && (!retry || page.attempts >= 3))
  )
    return view(row);
  await limit("EXTRACT", user.id);
  page.state = "running";
  page.attempts++;
  delete page.reason;
  const claimed = await save(row);
  const target = claimed.data.pages.find((p) => p.id === pageId)!;
  try {
    const bytes = target.fileId
      ? Buffer.from(await (await readFile(target.fileId, user)).arrayBuffer())
      : undefined;
    Object.assign(target, await extractReference(target, bytes, deadline));
  } catch (error) {
    target.state = "failed";
    target.reason =
      error instanceof NvidiaApiError
        ? error.code === "TIMEOUT"
          ? "NVIDIA timed out. Delivery uncertain."
          : "NVIDIA request failed. Check service availability before retrying."
        : error instanceof RequestError
          ? "Private file unavailable or page processing interrupted."
          : "Unable to validate page content. Check the source before retrying.";
  }
  return view(await save(claimed));
}
export function approvalStatement(
  id: string,
  ownerId: string,
  revision: number,
  examId: string,
  payload: object,
  digest: string,
) {
  return sql`select approve_exam_draft(${id}::uuid,${ownerId},${revision},${examId},${JSON.stringify(payload)}::jsonb,${digest}) as approval`;
}

type Upload = z.infer<typeof upload>;
const hashFile = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

function editable(data: DraftData) {
  if (
    data.rubric ||
    data.edits.length ||
    data.pages.some((p) => p.state === "running")
  )
    throw new RequestError(409, undefined, "locked");
}

async function prepareSource(
  file: File,
  role: SourcePage["role"],
  bytes: Buffer,
  remaining: number,
) {
  const mime = file.type;
  if (
    !bytes.length ||
    !["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(mime)
  )
    throw new RequestError(400, undefined, "format");
  if (bytes.length > positive("UPLOAD_BYTES", 3000000, 3000000))
    throw new RequestError(413, undefined, "bytes");
  let count: number;
  if (mime === "application/pdf") count = (await referencePdf(bytes)).count;
  else {
    try {
      count = await validateUpload(bytes, mime);
    } catch (e) {
      if (e instanceof RequestError)
        throw new RequestError(
          e.status,
          undefined,
          e.status === 413 ? "limit" : "format",
        );
      throw e;
    }
  }
  if (!count || count > remaining)
    throw new RequestError(413, undefined, "pages");
  const fileName =
    file.name
      .split(/[\\/]/)
      .pop()
      ?.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "")
      .slice(0, 255) || "Document";
  const fileId = await storeReference(bytes, mime).catch(() => {
    throw new RequestError(503, undefined, "storage");
  });
  const contentHash = hashFile(bytes);
  return Array.from({ length: count }, (_, i): SourcePage => ({
    role,
    fileName,
    fileBytes: bytes.length,
    fileId,
    contentHash,
    mime,
    id: randomUUID(),
    page: i + 1,
    filePage: i + 1,
    state: "pending",
    attempts: 0,
  }));
}

async function createWithPaper(user: AuthUser, cmd: Upload) {
  if (cmd.role !== "paper" || cmd.revision !== 0 || cmd.replaceId)
    throw new RequestError();
  const parsed = detailsSchema.safeParse(JSON.parse(cmd.details!));
  if (!parsed.success) throw new RequestError();
  const details = parsed.data;
  const bytes = Buffer.from(await cmd.file.arrayBuffer());
  const { db } = await getDbConnection();
  const replay = (row: Row) => {
    if (
      !row.data.pages.some(
        (p) => p.role === "paper" && p.contentHash === hashFile(bytes),
      ) ||
      Object.entries(details).some(
        ([key, value]) =>
          row.data.details[key as keyof typeof details] !== value,
      )
    )
      throw new RequestError(409);
    return view(row);
  };
  const [prior] = await db!.select().from(drafts).where(owns(user.id, cmd.id));
  if (prior) return replay(prior);
  const pages = await prepareSource(cmd.file, "paper", bytes, pagesLimit());
  // One insert for the details and every validated page. A unique request UUID
  // also recovers a lost create response without another private upload.
  const [created] = await db!
    .insert(drafts)
    .values({
      id: cmd.id,
      ownerId: user.id,
      data: { details, pages, edits: [] },
    })
    .onConflictDoNothing()
    .returning();
  if (created) return view(created);
  await discardReference(pages[0].fileId!);
  return replay(await load(user.id, cmd.id));
}

// Persist the detach first. A storage failure must never leave a draft pointing
// at deleted bytes. Cleanup is repeatable and checks all remaining references.
async function cleanup(row: Row) {
  if (!row.data.pendingRemoval?.length) return view(row);
  for (const id of row.data.pendingRemoval) {
    try {
      await discardReference(id);
    } catch {
      return view(row);
    }
  }
  const { db } = await getDbConnection();
  const [updated] = await db!
    .update(drafts)
    .set({ data: sql`${drafts.data} - 'pendingRemoval'` })
    .where(and(owns(row.ownerId, row.id), eq(drafts.revision, row.revision)))
    .returning();
  return view(updated || (await load(row.ownerId, row.id)));
}

async function changeSource(
  row: Row,
  cmd: (Upload & { action: "upload" }) | { action: "remove"; fileId: string },
) {
  const { pages } = row.data;
  const replaceId = cmd.action === "remove" ? cmd.fileId : cmd.replaceId;
  const target = replaceId
    ? pages.find((p) => p.fileId === replaceId)
    : undefined;
  if (replaceId && !target) throw new RequestError(404);
  const role = cmd.action === "remove" ? target!.role : cmd.role;
  if (target && target.role !== role) throw new RequestError(404);
  editable(row.data);
  const kept = pages.filter((p) => !target || p.fileId !== target.fileId);
  const offset = kept.filter((p) => p.role === role).length;
  let incoming: SourcePage[] = [];
  if (cmd.action === "upload") {
    const bytes = Buffer.from(await cmd.file.arrayBuffer());
    const hash = hashFile(bytes);
    if (pages.some((p) => p.role === role && p.contentHash === hash)) {
      if (target && target.contentHash !== hash) throw new RequestError(409);
      return view(row);
    }
    incoming = await prepareSource(
      cmd.file,
      role,
      bytes,
      pagesLimit() - offset,
    );
  }
  const group = kept.filter((p) => p.role === role);
  group.splice(target ? target.page - 1 : group.length, 0, ...incoming);
  group.forEach((p, i) => {
    p.page = i + 1;
  });
  const other = kept.filter((p) => p.role !== role);
  row.data.pages =
    role === "paper" ? [...group, ...other] : [...other, ...group];
  if (replaceId)
    row.data.pendingRemoval = [...(row.data.pendingRemoval ?? []), replaceId];
  row.data.lifecycle = "draft";
  row.data.reviewed = false;
  delete row.data.matches;
  let updated: Row;
  try {
    updated = await save(row);
  } catch (e) {
    // Only a definite compare-and-swap rejection proves our new blob lost.
    if (e instanceof RequestError && e.status === 409 && incoming.length)
      await discardReference(incoming[0].fileId!);
    throw e;
  }
  return cleanup(updated);
}

async function parseCommand(req: Request) {
  if (req.headers.get("content-type")?.startsWith("multipart/form-data")) {
    const form = await req.formData().catch(() => {
      throw new RequestError();
    });
    const result = upload.safeParse(Object.fromEntries(form));
    if (
      !result.success ||
      Array.from(form.keys()).length !== Object.keys(result.data).length
    )
      throw new RequestError(400, undefined, "upload");
    return { action: "upload" as const, ...result.data };
  }
  const result = command.safeParse(await req.json());
  if (!result.success) throw new RequestError();
  return result.data;
}
export async function changeDraft(
  user: AuthUser,
  req: Request,
  deadline: number,
) {
  const cmd = await parseCommand(req);
  if (cmd.action === "create") {
    const { db } = await getDbConnection();
    const data: DraftData = { details: cmd.details, pages: [], edits: [] };
    const [created] = await db!
      .insert(drafts)
      .values({ id: crypto.randomUUID(), ownerId: user.id, data })
      .returning();
    return view(created);
  }
  if (cmd.action === "upload" && cmd.details !== undefined)
    return createWithPaper(user, cmd);
  const row = await load(user.id, cmd.id);
  if (cmd.action === "revise") {
    if (row.revision !== cmd.revision || row.data.lifecycle !== "approved")
      throw new RequestError(409);
    const { db } = await getDbConnection();
    const data: DraftData = {
      ...row.data,
      lifecycle: "needs_review",
      approvedExamId: undefined,
      reviewed: false,
      seriesId: row.data.seriesId ?? row.id,
      rubricVersion: (row.data.rubricVersion ?? 1) + 1,
    };
    const [created] = await db!
      .insert(drafts)
      .values({ id: randomUUID(), ownerId: user.id, data })
      .onConflictDoNothing()
      .returning();
    if (!created) throw new RequestError(409);
    return view(created);
  }
  if (row.data.lifecycle === "approved" || row.data.lifecycle === "archived")
    throw new RequestError(409);
  if (cmd.revision !== row.revision) {
    if (cmd.action === "extract") return view(row);
    throw new RequestError(409);
  }
  const { pages, edits } = row.data;
  if (cmd.action === "remove" || cmd.action === "upload")
    return changeSource(row, cmd);
  if (cmd.action === "cleanup") return cleanup(row);
  if (cmd.action === "archive") {
    row.data.lifecycle = "archived";
    return view(await save(row));
  }
  if (cmd.action === "rematch") {
    if (pages.some((p) => p.state === "running")) throw new RequestError(409);
    const manualQuestions = (row.data.rubric ?? []).filter((q) => q.manual);
    delete row.data.matches;
    delete row.data.rubric;
    const freshView = view(row);
    const generated = generateDraftRubric(freshView);
    row.data.rubric = [...generated.rubric, ...manualQuestions];
    if (!row.data.details.totalMarks && generated.inferredTotalMarks) {
      row.data.details.totalMarks = generated.inferredTotalMarks;
    }
    row.data.reviewed = false;
    row.data.editedBy = user.id;
    row.data.editedAt = new Date().toISOString();
    row.data.lifecycle = "needs_review";
    return view(await save(row));
  }
  if (cmd.action === "extract") {
    if (row.data.rubric) {
      row.data.reviewed = false;
      row.data.lifecycle = "needs_review";
    }
    return extract(user, row, cmd.pageId, !!cmd.retry, deadline);
  }
  if (cmd.action === "validate" || cmd.action === "approve") {
    const current = view(row);
    const issues = validateRubric(current);
    if (cmd.action === "validate") {
      row.data.lifecycle = issues.length
        ? "needs_review"
        : "ready_for_approval";
      return { ...view(await save(row)), issues };
    }
    if (issues.length) return { ...current, issues };
    if (row.data.lifecycle !== "ready_for_approval")
      throw new RequestError(409);
    const { db } = await getDbConnection();
    if (!db) throw new RequestError(503);
    const examId = randomUUID();
    const paperDocIds = [
      ...new Set(
        pages
          .filter((p) => p.role === "paper" && p.fileId)
          .map((p) => p.fileId!),
      ),
    ];
    const solutionDocIds = [
      ...new Set(
        pages
          .filter((p) => p.role === "solution" && p.fileId)
          .map((p) => p.fileId!),
      ),
    ];
    const payload = {
      examId,
      draftId: row.id,
      seriesId: row.data.seriesId ?? row.id,
      version: row.data.rubricVersion ?? 1,
      approvedBy: user.id,
      approvedAt: new Date().toISOString(),
      questionPaperDocumentId: paperDocIds[0] ?? null,
      officialSolutionDocumentId: solutionDocIds[0] ?? null,
      questionPaperDocumentIds: paperDocIds,
      officialSolutionDocumentIds: solutionDocIds,
      details: row.data.details,
      questions: row.data.rubric,
      sources: pages.map(({ id, role, page, fileId, filePage, fileName }) => ({
        id,
        role,
        page,
        fileId,
        filePage,
        fileName,
      })),
      matches: row.data.matches,
      reviewed: row.data.reviewed,
    };
    const digest = createHash("sha256")
      .update(JSON.stringify(payload))
      .digest("hex");
    // One statement and one transaction on both PGlite and Neon HTTP.
    const result = await db
      .execute(
        approvalStatement(
          row.id,
          user.id,
          cmd.revision,
          examId,
          payload,
          digest,
        ),
      )
      .catch((e) => {
        const code = e.cause?.code ?? e.code;
        if (["23505", "40001"].includes(code)) throw new RequestError(409);
        if (code === "P0002") throw new RequestError(404);
        throw e;
      });
    return {
      ...(await readDrafts(user.id, row.id)),
      approval: result.rows[0].approval,
    };
  }
  if (cmd.action === "rubric" || cmd.action === "match") {
    if (pages.some((p) => p.state === "running")) throw new RequestError(409);
    const current = view(row);
    const validSolutions = new Set(current.solutions.map((s) => s.id));
    const known = new Set(current.questions.map((q) => q.questionId));
    if (cmd.action === "rubric") {
      if (Buffer.byteLength(JSON.stringify(cmd)) > 500000)
        throw new RequestError(413);
      const ids = new Set(cmd.rubric.map((q) => q.questionId));
      if (
        ids.size !== cmd.rubric.length ||
        current.questions.some((q) => !ids.has(q.questionId)) ||
        cmd.rubric.some((q) =>
          q.manual ? known.has(q.questionId) : !known.has(q.questionId),
        )
      )
        throw new RequestError();
      const matches = Object.fromEntries(
        cmd.rubric.map((q) => [q.questionId, q.matchingSolutionId]),
      );
      if (
        Object.entries(cmd.matches ?? {}).some(
          ([id, value]) => matches[id] !== value,
        )
      )
        throw new RequestError();
      row.data.matches = matches;
      row.data.rubric = cmd.rubric;
      row.data.reviewed = cmd.reviewed;
      if (cmd.totalMarks !== undefined)
        row.data.details.totalMarks = cmd.totalMarks;
    } else {
      if (
        !known.has(cmd.questionId) &&
        !row.data.rubric?.some((q) => q.questionId === cmd.questionId)
      )
        throw new RequestError();
      const id = cmd.solutionId || null;
      const matches = { ...row.data.matches };
      if (id) {
        for (const q of [...current.questions, ...(row.data.rubric ?? [])])
          if (q.matchingSolutionId === id) matches[q.questionId] = null;
      }
      matches[cmd.questionId] = id;
      row.data.matches = matches;
      const updatedView = view(row);
      for (const [idx, q] of (row.data.rubric ?? []).entries()) {
        if (
          q.questionId !== cmd.questionId &&
          (!id || q.matchingSolutionId !== id)
        )
          continue;
        const nextMatchId = matches[q.questionId] ?? null;
        const updatedSource = updatedView.questions.find(
          (x) => x.questionId === q.questionId,
        );
        if (updatedSource && nextMatchId) {
          const rebuilt = buildRubricQuestionFromSource(updatedView, updatedSource);
          row.data.rubric![idx] = {
            ...q,
            matchingSolutionId: nextMatchId,
            reviewed: false,
            manualAnswer: false,
            officialAnswer: rebuilt.officialAnswer,
            solutionSteps: rebuilt.solutionSteps,
            criteria: rebuilt.criteria.length ? rebuilt.criteria : q.criteria,
            increment: q.increment ?? rebuilt.increment,
            correctOption: rebuilt.correctOption,
            questionType: rebuilt.questionType,
            options: rebuilt.options,
          };
        } else {
          q.matchingSolutionId = nextMatchId;
          q.reviewed = false;
          q.manualAnswer = false;
          const solution = current.solutions.find(
            (s) => s.id === q.matchingSolutionId,
          );
          q.officialAnswer = solution?.item.officialAnswer ?? "";
          q.solutionSteps = solution?.item.solutionSteps ?? [];
        }
      }
      row.data.reviewed = false;
    }
    const chosen = Object.values(row.data.matches).filter(
      (id): id is string => id !== null,
    );
    if (
      new Set(chosen).size !== chosen.length ||
      chosen.some((id) => !validSolutions.has(id))
    )
      throw new RequestError();
    row.data.editedBy = user.id;
    row.data.editedAt = new Date().toISOString();
    row.data.lifecycle = "needs_review";
    return view(await save(row));
  }
  if (row.data.rubric) throw new RequestError(409);
  if (cmd.action === "edit") {
    const current = view(row);
    if (
      !current.complete ||
      !current.questions.some((q) => q.questionId === cmd.edit.questionId)
    )
      throw new RequestError();
    row.data.edits = [
      ...edits.filter((e) => e.questionId !== cmd.edit.questionId),
      cmd.edit,
    ];
    if (Buffer.byteLength(JSON.stringify(row.data.edits)) > 300000)
      throw new RequestError(413);
  } else {
    if (pages.some((p) => p.state !== "pending")) throw new RequestError(409);
    const offset = pages.filter((p) => p.role === "solution").length;
    if (offset >= pagesLimit()) throw new RequestError(413, undefined, "pages");
    if (pages.some((p) => p.typed === cmd.text)) return view(row);
    pages.push({
      typed: cmd.text,
      id: randomUUID(),
      role: "solution",
      page: offset + 1,
      filePage: 1,
      state: "pending",
      attempts: 0,
    });
  }
  return view(await save(row));
}
