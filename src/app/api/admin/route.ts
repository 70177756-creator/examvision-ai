import { guarded, limit, RequestError } from "@/lib/security";
import { sql, desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDbConnection } from "@/db";
import {
  exams,
  gradedAnswers,
  questions,
  submissions,
  subscriptionRequests,
  trainingSamples,
  users,
} from "@/db/schema";
import {
  getCurrentSessionUser,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from "@/lib/auth";
import { GlobalAppConfig, SubscriptionPlanId } from "@/lib/appConfig";
import { getInMemoryStore } from "@/lib/inMemoryStore";
import {
  getGlobalAppConfig,
  getReceivingAccountsWithUsage,
  saveGlobalAppConfig,
} from "@/lib/quotaAndSettings";

async function requireAdminOrCheckZeroAdmins() {
  const user = await getCurrentSessionUser();
  if (!user) return { user: null, isAdmin: false, zeroAdminsInDb: false };
  if (user.role === "admin") return { user, isAdmin: true, zeroAdminsInDb: false };

  const { db } = await getDbConnection();
  if (!db) {
    const anyAdmin = getInMemoryStore().users.some((u) => u.role === "admin");
    return { user, isAdmin: false, zeroAdminsInDb: !anyAdmin };
  }
  const adminRows = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, "admin"))
    .limit(1);
  return { user, isAdmin: false, zeroAdminsInDb: adminRows.length === 0 };
}

async function handleGET() {
  const { user, isAdmin, zeroAdminsInDb } = await requireAdminOrCheckZeroAdmins();
  if (!user) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  if (!isAdmin) {
    return NextResponse.json(
      {
        error: "Owner access required.",
        canClaimOwner: true,
        zeroAdminsInDb,
      },
      { status: 403 }
    );
  }

  const [appConfig, receivingWallets, conn] = await Promise.all([
    getGlobalAppConfig(),
    getReceivingAccountsWithUsage(),
    getDbConnection(),
  ]);
  const { db } = conn;

  if (!db) {
    const mem = getInMemoryStore();
    return NextResponse.json({
      appConfig,
      receivingWallets,
      tables: {
        users: mem.users.map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
          department: u.department,
          plan: u.plan || "free",
          autoRenew: u.autoRenew ?? false,
          subscriptionStatus: u.subscriptionStatus || "free",
          subscriptionRenewsAt: u.subscriptionRenewsAt || null,
          dailyPagesUsed: u.dailyPagesUsed || 0,
          monthlyPagesUsed: u.monthlyPagesUsed || 0,
          customPageLimit: u.customPageLimit ?? null,
          createdAt: new Date().toISOString(),
        })),
        exams: mem.exams.map((e) => ({
          id: e.id,
          title: e.title,
          subject: e.subject,
          gradeLevel: e.gradeLevel,
          totalMarks: e.totalMarks,
          createdBy: mem.examOwners[e.id] || null,
          createdAt: e.createdAt,
        })),
        questions: mem.exams.flatMap((e) =>
          e.questions.map((q) => ({
            id: q.id,
            examId: e.id,
            questionNumber: q.number,
            type: q.type,
            prompt: q.prompt,
            maxMarks: q.maxMarks,
            referenceAnswer: q.referenceAnswer,
          }))
        ),
        submissions: mem.submissions.map((s) => ({
          id: s.id,
          examId: s.examId,
          studentName: s.studentName,
          studentRollNo: s.rollNumber,
          status: s.reviewStatus,
          totalMarks: s.totalAwarded,
          maxTotalMarks: s.totalMax,
          createdAt: s.submittedAt,
        })),
        gradedAnswers: mem.submissions.flatMap((s) =>
          s.questionResults.map((qr) => ({
            id: `ga-${s.id}-${qr.questionId}`,
            submissionId: s.id,
            questionId: qr.questionId,
            ocrText: qr.extractedText,
            awardedMarks: qr.awardedMarks,
            needsReview: qr.needsHumanReview,
            teacherOverridden: Boolean(qr.teacherOverridden),
          }))
        ),
        subscriptionRequests: mem.subscriptionRequests,
        trainingSamples: mem.trainingSamples,
      },
    });
  }

  const [userRows, examRows, questionRows, subRows, gaRows, reqRows, tsRows] =
    await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      db.select().from(exams).orderBy(desc(exams.createdAt)),
      db.select().from(questions),
      db.select().from(submissions).orderBy(desc(submissions.createdAt)),
      db.select().from(gradedAnswers),
      db.select().from(subscriptionRequests).orderBy(desc(subscriptionRequests.createdAt)),
      db.select().from(trainingSamples).orderBy(desc(trainingSamples.createdAt)).limit(500),
    ]);

  return NextResponse.json({
    appConfig,
    receivingWallets,
    tables: {
      users: userRows.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        department: u.department,
        plan: u.plan,
        autoRenew: u.autoRenew,
        subscriptionStatus: u.subscriptionStatus,
        subscriptionRenewsAt: u.subscriptionRenewsAt
          ? u.subscriptionRenewsAt.toISOString()
          : null,
        dailyPagesUsed: u.dailyPagesUsed,
        monthlyPagesUsed: u.monthlyPagesUsed,
        customPageLimit: u.customPageLimit,
        createdAt: u.createdAt.toISOString(),
      })),
      exams: examRows.map((e) => ({
        id: e.id,
        title: e.title,
        subject: e.subject,
        gradeLevel: e.gradeLevel,
        totalMarks: e.totalMarks,
        createdBy: e.createdBy,
        createdAt: e.createdAt.toISOString(),
      })),
      questions: questionRows.map((q) => ({
        id: q.id,
        examId: q.examId,
        questionNumber: q.questionNumber,
        type: q.type,
        prompt: q.prompt,
        maxMarks: q.maxMarks,
        referenceAnswer: q.referenceAnswer,
      })),
      submissions: subRows.map((s) => ({
        id: s.id,
        examId: s.examId,
        studentName: s.studentName,
        studentRollNo: s.studentRollNo,
        status: s.status,
        totalMarks: s.totalMarks,
        maxTotalMarks: s.maxTotalMarks,
        createdAt: s.createdAt.toISOString(),
      })),
      gradedAnswers: gaRows.map((g) => ({
        id: g.id,
        submissionId: g.submissionId,
        questionId: g.questionId,
        ocrText: g.ocrText,
        awardedMarks: g.awardedMarks,
        needsReview: g.needsReview,
        teacherOverridden: g.teacherOverridden,
      })),
      subscriptionRequests: reqRows.map((r) => ({
        id: r.id,
        userId: r.userId,
        userEmail: r.userEmail,
        userName: r.userName,
        requestedPlan: r.requestedPlan,
        amountUsd: r.amountUsd,
        amountPkr: r.amountPkr,
        paymentMethod: r.paymentMethod,
        receivingAccountId: r.receivingAccountId,
        receivingProvider: r.receivingProvider,
        receivingAccountNumber: r.receivingAccountNumber,
        autoRenewRequested: r.autoRenewRequested,
        transactionId: r.transactionId,
        senderAccount: r.senderAccount,
        receiptUrl: r.receiptUrl,
        organizationName: r.organizationName,
        notes: r.notes,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
      })),
      trainingSamples: tsRows.map((t) => ({
        id: t.id,
        questionType: t.questionType,
        questionPrompt: t.questionPrompt,
        referenceAnswer: t.referenceAnswer,
        sanitizedStudentAnswer: t.sanitizedStudentAnswer,
        awardedMarks: t.awardedMarks,
        maxMarks: t.maxMarks,
        normalizedScore: t.normalizedScore,
        teacherVerified: t.teacherVerified,
        trainedInModel: t.trainedInModel,
        createdAt: t.createdAt.toISOString(),
      })),
    },
  });
}

async function handlePOST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "");
  const { user, isAdmin, zeroAdminsInDb } = await requireAdminOrCheckZeroAdmins();

  if (!user) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

  const { db } = await getDbConnection();

  if (action === "claim_owner") {
    await limit("OWNER", user.id);
    const code = process.env.OWNER_ACCESS_CODE?.trim();
    if (!code || code === process.env.AUTH_SECRET || code !== body.accessCode) {
      return NextResponse.json(
        { error: "Invalid Owner Access Key." },
        { status: 403 }
      );
    }

    if (!db) {
      const memU = getInMemoryStore().users.find((u) => u.id === user.id);
      if (memU) memU.role = "admin";
    } else {
      await db.update(users).set({ role: "admin" }).where(eq(users.id, user.id));
    }

    const updatedUser = { ...user, role: "admin" as const };
    const token = await signSessionToken(updatedUser);
    const res = NextResponse.json({ ok: true, user: updatedUser });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
    return res;
  }

  if (!isAdmin) {
    return NextResponse.json({ error: "Owner privileges required." }, { status: 403 });
  }

  // 1. Update Global App Config (Pricing, Limits, Receiving Accounts, Model Flags, Banners)
  if (action === "save_app_config") {
    const saved = await saveGlobalAppConfig(body.config as GlobalAppConfig);
    const receivingWallets = await getReceivingAccountsWithUsage();
    return NextResponse.json({ ok: true, appConfig: saved, receivingWallets });
  }


  // 2. Direct User Row Edit (role, plan, autoRenew, quota reset, custom limit, name, department)
  if (action === "update_user") {
    const targetId = String(body.id || "");
    const nextPlan = String(body.plan || "free") as SubscriptionPlanId;
    const patch = {
      name: String(body.name || "").trim(),
      department: String(body.department || "").trim(),
      role: (body.role === "admin" ? "admin" : "teacher") as "admin" | "teacher",
      plan: nextPlan,
      ...(body.autoRenew !== undefined ? { autoRenew: Boolean(body.autoRenew) } : {}),
      ...(nextPlan === "free"
        ? { autoRenew: false, subscriptionStatus: "free", subscriptionRenewsAt: null }
        : body.subscriptionStatus
        ? { subscriptionStatus: String(body.subscriptionStatus) }
        : {}),
      customPageLimit:
        body.customPageLimit === "" || body.customPageLimit === null || body.customPageLimit === undefined
          ? null
          : Math.max(0, Number(body.customPageLimit)),
      ...(body.resetUsage ? { dailyPagesUsed: 0, monthlyPagesUsed: 0 } : {}),
    };

    if (!db) {
      const memU = getInMemoryStore().users.find((u) => u.id === targetId);
      if (memU) Object.assign(memU, patch);
    } else {
      await db.update(users).set(patch).where(eq(users.id, targetId));
    }
    return NextResponse.json({ ok: true });
  }

  // 3. Direct Exam Row Edit
  if (action === "update_exam") {
    const targetId = String(body.id || "");
    const patch = {
      title: String(body.title || "").trim(),
      subject: String(body.subject || "").trim(),
      gradeLevel: String(body.gradeLevel || "").trim(),
      totalMarks: Number(body.totalMarks || 0),
    };
    if (!db) {
      const ex = getInMemoryStore().exams.find((e) => e.id === targetId);
      if (ex) Object.assign(ex, patch);
    } else {
      await db.update(exams).set(patch).where(eq(exams.id, targetId));
    }
    return NextResponse.json({ ok: true });
  }

  // 4. Direct Question Row Edit
  if (action === "update_question") {
    const targetId = String(body.id || "");
    const patch = {
      prompt: String(body.prompt || ""),
      type: String(body.type || "SHORT_ANSWER"),
      maxMarks: Number(body.maxMarks || 1),
      referenceAnswer: String(body.referenceAnswer || ""),
    };
    if (db) {
      await db.update(questions).set(patch).where(eq(questions.id, targetId));
    }
    return NextResponse.json({ ok: true });
  }

  // 5. Direct Submission Row Edit
  if (action === "update_submission") {
    const targetId = String(body.id || "");
    const patch = {
      studentName: String(body.studentName || "").trim(),
      studentRollNo: String(body.studentRollNo || "").trim(),
      totalMarks: Number(body.totalMarks || 0),
      status: String(body.status || "needs_review"),
    };
    if (db) {
      await db.update(submissions).set(patch).where(eq(submissions.id, targetId));
    }
    return NextResponse.json({ ok: true });
  }

  // 6. Direct Graded Answer Row Edit
  if (action === "update_graded_answer") {
    const targetId = String(body.id || "");
    const patch = {
      ocrText: String(body.ocrText || ""),
      awardedMarks: Number(body.awardedMarks || 0),
      needsReview: Boolean(body.needsReview),
      teacherOverridden: true,
    };
    if (db) {
      await db.update(gradedAnswers).set(patch).where(eq(gradedAnswers.id, targetId));
    }
    return NextResponse.json({ ok: true });
  }

  // 7. Approve or Reject Subscription Upgrade Request (1-click updates user's plan + billing cycle!)
  if (action === "handle_subscription_request") {
    const reqId = String(body.id || "");
    const decision = body.decision === "approved" ? "approved" : "rejected";

    if (!db) {
      const mem = getInMemoryStore();
      const r = mem.subscriptionRequests.find((x) => x.id === reqId);
      if (r) {
        r.status = decision;
        if (decision === "approved") {
          const u = mem.users.find((x) => x.id === r.userId);
          if (u) {
            const isYearly =
              r.requestedPlan === "pro_yearly" ||
              (r.notes || "").toLowerCase().includes("yearly");
            const days = isYearly ? 365 : 30;
            const baseMs = u.subscriptionRenewsAt
              ? Math.max(Date.now(), new Date(u.subscriptionRenewsAt).getTime())
              : Date.now();
            u.plan = r.requestedPlan;
            u.subscriptionStatus = "active";
            u.autoRenew = r.autoRenewRequested ?? true;
            u.subscriptionRenewsAt = new Date(baseMs + days * 86400000).toISOString();
          }
        }
      }
    } else {
      // A retry cannot apply a second billing period. Either both writes commit or neither does.
      const result = await db.execute(sql`
        WITH decided AS (
          UPDATE subscription_requests SET status = ${decision}
          WHERE id = ${reqId} AND status = 'pending'
          RETURNING user_id, requested_plan, auto_renew_requested, annual_billing, status
        ), activated AS (
          UPDATE users AS u SET plan = d.requested_plan, subscription_status = 'active',
            auto_renew = d.auto_renew_requested,
            subscription_renews_at = greatest(now(), u.subscription_renews_at) +
              CASE WHEN d.requested_plan = 'pro_yearly' OR d.annual_billing
                   THEN interval '365 days' ELSE interval '30 days' END
          FROM decided d WHERE u.id = d.user_id AND d.status = 'approved'
          RETURNING u.id
        )
        SELECT status FROM decided`);
      if (!result.rows.length) throw new RequestError(409);
    }
    return NextResponse.json({ ok: true });
  }

  // 8. Delete Any Database Row (users, exams, questions, submissions, graded_answers, subscription_requests)
  if (action === "delete_row") {
    const table = String(body.table || "");
    const targetId = String(body.id || "");

    if (table === "users" && targetId === user.id) {
      return NextResponse.json(
        { error: "Cannot delete your own active Owner account." },
        { status: 400 }
      );
    }

    if (!db) {
      const mem = getInMemoryStore();
      if (table === "users") mem.users = mem.users.filter((x) => x.id !== targetId);
      if (table === "exams") mem.exams = mem.exams.filter((x) => x.id !== targetId);
      if (table === "submissions")
        mem.submissions = mem.submissions.filter((x) => x.id !== targetId);
      if (table === "subscriptionRequests")
        mem.subscriptionRequests = mem.subscriptionRequests.filter((x) => x.id !== targetId);
      if (table === "trainingSamples")
        mem.trainingSamples = mem.trainingSamples.filter((x) => x.id !== targetId);
      return NextResponse.json({ ok: true });
    }

    if (table === "users") await db.delete(users).where(eq(users.id, targetId));
    else if (table === "exams") await db.delete(exams).where(eq(exams.id, targetId));
    else if (table === "questions") await db.delete(questions).where(eq(questions.id, targetId));
    else if (table === "submissions")
      await db.delete(submissions).where(eq(submissions.id, targetId));
    else if (table === "gradedAnswers")
      await db.delete(gradedAnswers).where(eq(gradedAnswers.id, targetId));
    else if (table === "subscriptionRequests")
      await db.delete(subscriptionRequests).where(eq(subscriptionRequests.id, targetId));
    else if (table === "trainingSamples")
      await db.delete(trainingSamples).where(eq(trainingSamples.id, targetId));
    else {
      return NextResponse.json({ error: "Unknown table name." }, { status: 400 });
    }

    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unsupported admin action." }, { status: 400 });
}

export const GET = guarded(handleGET);
export const POST = guarded(handlePOST);
