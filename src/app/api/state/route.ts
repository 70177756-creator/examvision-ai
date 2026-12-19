import { guarded, limit, RequestError } from "@/lib/security";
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
  checkout,
  getUserQuotaSnapshot,
  updateUserAutoRenewSetting,
} from "@/lib/quotaAndSettings";
import { storeImage } from "@/lib/blobStorage";
import { SubscriptionPlanId } from "@/lib/appConfig";
import { Exam, StudentSubmission } from "@/types/exam";

async function handleGET() {
  const currentUser = await getCurrentSessionUser();
  const config = await getGlobalAppConfig();
  const { announcementBanner, maintenanceMode, signupsEnabled } = config;
  const appConfig = { announcementBanner, maintenanceMode, signupsEnabled };
  if (!currentUser) {
    return NextResponse.json({
      currentUser: null,
      exams: [],
      submissions: [],
      quota: null,
      appConfig,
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
    appConfig: {
      ...appConfig,
      paymentReceiver: { usdToPkrRate: config.paymentReceiver.usdToPkrRate },
      plans: Object.fromEntries(["free","pro_monthly","pro_yearly","organization"].map(key => {
        const p = config.plans[key as SubscriptionPlanId];
        return [key, { name: p.name, priceUsd: p.priceUsd, tagline: p.tagline, features: p.features,
          dailyPageLimit: "dailyPageLimit" in p ? p.dailyPageLimit : undefined,
          monthlyPageLimit: "monthlyPageLimit" in p ? p.monthlyPageLimit : undefined,
          monthlyEquivalentUsd: "monthlyEquivalentUsd" in p ? p.monthlyEquivalentUsd : undefined,
          yearlyPriceUsd: "yearlyPriceUsd" in p ? p.yearlyPriceUsd : undefined,
          includedSeats: "includedSeats" in p ? p.includedSeats : undefined }];
      })),
    },
  });
}

async function handlePOST(req: NextRequest) {
  const currentUser = await getCurrentSessionUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  }
  const body = await req.json();

  if (body.action === "save_exam") {
    try {
      const saved = await upsertExamInDb(body.exam as Exam, currentUser.id);
      return NextResponse.json({ ok: true, exam: saved });
    } catch (err) {
      if (!(err instanceof Error && err.message === "FORBIDDEN")) throw err;
      return NextResponse.json({ error: "Could not save this exam." }, { status: 403 });
    }
  }

  if (body.action === "delete_exam") {
    const exam = await fetchExamByIdFromDb(String(body.examId), currentUser.id);
    if (!exam) throw new RequestError(404);
    if (exam.approval) throw new RequestError(409);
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

  if (body.action === "checkout") {
    return NextResponse.json(await checkout(body.requestedPlan, body.annual === true));
  }

  if (body.action === "request_plan_upgrade") {
    const requestedPlan = String(body.requestedPlan || "pro_monthly") as SubscriptionPlanId;
    const validPlans: SubscriptionPlanId[] = [
      "pro_monthly",
      "pro_yearly",
      "organization",
    ];
    if (!validPlans.includes(requestedPlan)) {
      return NextResponse.json({ error: "Invalid subscription plan." }, { status: 400 });
    }
    let receiptUrl = String(body.receiptUrl || "").trim();
    await limit("UPLOAD", currentUser.id);
    if (receiptUrl) receiptUrl = await storeImage(receiptUrl, currentUser.id, "receipt");
    const created = await createSubscriptionUpgradeRequest({
      userId: currentUser.id,
      userEmail: currentUser.email,
      userName: currentUser.name,
      requestedPlan,
      annual: body.annual === true,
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

async function handlePATCH(req: NextRequest) {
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

    return NextResponse.json({ ok: true, submission: persisted });
  }

  return NextResponse.json({ error: "Unsupported PATCH action" }, { status: 400 });
}

export const GET = guarded(handleGET);
export const POST = guarded(handlePOST);
export const PATCH = guarded(handlePATCH);
