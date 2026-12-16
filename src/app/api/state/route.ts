import { NextRequest, NextResponse } from "next/server";
import { getCurrentSessionUser } from "@/lib/auth";
import {
  deleteExamFromDb,
  fetchAllExamsFromDb,
  fetchAllSubmissionsFromDb,
  fetchExamByIdFromDb,
  updateSubmissionInDb,
  upsertExamInDb,
} from "@/lib/dbQueries";
import {
  cancelUserSubscription,
  createSubscriptionUpgradeRequest,
  getGlobalAppConfig,
  getReceivingAccountsWithUsage,
  getUserQuotaSnapshot,
  updateUserAutoRenewSetting,
} from "@/lib/quotaAndSettings";
import { recordSubmissionTrainingSamples } from "@/lib/continualLearning";
import { uploadScanToVercelBlob } from "@/lib/blobStorage";
import { SubscriptionPlanId } from "@/lib/appConfig";
import { Exam, StudentSubmission } from "@/types/exam";

export async function GET() {
  const [currentUser, appConfig, receivingWallets] = await Promise.all([
    getCurrentSessionUser(),
    getGlobalAppConfig(),
    getReceivingAccountsWithUsage(),
  ]);
  if (!currentUser) {
    return NextResponse.json({
      currentUser: null,
      exams: [],
      submissions: [],
      quota: null,
      appConfig,
      receivingWallets,
    });
  }

  const [exams, submissions, quota] = await Promise.all([
    fetchAllExamsFromDb(currentUser.id),
    fetchAllSubmissionsFromDb(currentUser.id),
    getUserQuotaSnapshot(currentUser.id),
  ]);

  return NextResponse.json({
    currentUser,
    exams,
    submissions,
    quota,
    appConfig,
    receivingWallets,
  });
}

export async function POST(req: NextRequest) {
  const currentUser = await getCurrentSessionUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  }
  const body = await req.json();

  if (body.action === "save_exam") {
    try {
      const saved = await upsertExamInDb(body.exam as Exam, currentUser.id);
      return NextResponse.json({ ok: true, exam: saved });
    } catch {
      return NextResponse.json({ error: "Could not save this exam." }, { status: 403 });
    }
  }

  if (body.action === "delete_exam") {
    await deleteExamFromDb(String(body.examId), currentUser.id);
    return NextResponse.json({ ok: true });
  }

  if (body.action === "toggle_auto_renew") {
    const quota = await updateUserAutoRenewSetting(
      currentUser.id,
      Boolean(body.autoRenew)
    );
    return NextResponse.json({ ok: true, quota });
  }

  if (body.action === "cancel_subscription") {
    const quota = await cancelUserSubscription(
      currentUser.id,
      Boolean(body.immediate)
    );
    return NextResponse.json({ ok: true, quota });
  }

  if (body.action === "request_plan_upgrade") {
    const requestedPlan = String(body.requestedPlan || "pro_monthly") as SubscriptionPlanId;
    const validPlans: SubscriptionPlanId[] = [
      "free",
      "pro_monthly",
      "pro_yearly",
      "organization",
    ];
    if (!validPlans.includes(requestedPlan)) {
      return NextResponse.json({ error: "Invalid subscription plan." }, { status: 400 });
    }
    let receiptUrl = String(body.receiptUrl || "").trim();
    if (receiptUrl.startsWith("data:image")) {
      const uploaded = await uploadScanToVercelBlob(
        receiptUrl,
        `payment-receipt-${currentUser.id}`,
        "image/jpeg"
      );
      if (uploaded.storedInBlob) {
        receiptUrl = uploaded.url;
      }
    }
    const created = await createSubscriptionUpgradeRequest({
      userId: currentUser.id,
      userEmail: currentUser.email,
      userName: currentUser.name,
      requestedPlan,
      amountUsd: body.amountUsd ? Number(body.amountUsd) : undefined,
      amountPkr: body.amountPkr ? Number(body.amountPkr) : undefined,
      paymentMethod: body.paymentMethod,
      receivingAccountId: body.receivingAccountId,
      receivingProvider: body.receivingProvider,
      receivingAccountNumber: body.receivingAccountNumber,
      autoRenewRequested:
        body.autoRenewRequested === undefined ? true : Boolean(body.autoRenewRequested),
      transactionId: body.transactionId,
      senderAccount: body.senderAccount,
      receiptUrl,
      organizationName: body.organizationName,
      notes: body.notes,
    });
    return NextResponse.json({
      ok: true,
      requestId: created.id,
      routedTo: created.routedTo,
    });
  }

  return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
}

export async function PATCH(req: NextRequest) {
  const currentUser = await getCurrentSessionUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  }
  const body = await req.json();

  if (body.action === "update_submission") {
    const persisted = await updateSubmissionInDb(
      body.submission as StudentSubmission,
      currentUser.id
    );
    if (!persisted) {
      return NextResponse.json({ error: "Paper not found." }, { status: 404 });
    }
    fetchExamByIdFromDb(persisted.examId, currentUser.id)
      .then((ex) => recordSubmissionTrainingSamples(persisted, ex, true))
      .catch(() => undefined);
    return NextResponse.json({ ok: true, submission: persisted });
  }

  return NextResponse.json({ error: "Unsupported PATCH action" }, { status: 400 });
}
