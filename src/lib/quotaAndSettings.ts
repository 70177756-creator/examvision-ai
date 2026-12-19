import { eq, and } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { appSettings, subscriptionRequests, users } from "@/db/schema";
import {
  buildQuotaSnapshot,
  currentMonthUtcString,
  DEFAULT_APP_CONFIG,
  DEFAULT_RECEIVING_ACCOUNTS,
  GlobalAppConfig,
  ReceivingWalletWithUsage,
  selectActiveReceivingWallet,
  SubscriptionPlanId,
  todayUtcString,
  UserQuotaSnapshot,
} from "@/lib/appConfig";
export { selectActiveReceivingWallet };
import { getInMemoryStore } from "@/lib/inMemoryStore";

import { RequestError } from "@/lib/security";

const SETTINGS_KEY = "global_config";

export async function getGlobalAppConfig(): Promise<GlobalAppConfig> {
  const { db } = await getDbConnection();
  if (!db) {
    return getInMemoryStore().appConfig;
  }
  const rows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, SETTINGS_KEY))
    .limit(1);
  if (rows[0]?.config) {
    const savedAccounts =
      Array.isArray(rows[0].config.receivingAccounts) &&
      rows[0].config.receivingAccounts.length > 0
        ? rows[0].config.receivingAccounts
        : DEFAULT_RECEIVING_ACCOUNTS;

    return {
      ...DEFAULT_APP_CONFIG,
      ...rows[0].config,
      receivingAccounts: savedAccounts,
      paymentReceiver: {
        ...DEFAULT_APP_CONFIG.paymentReceiver,
        ...(rows[0].config.paymentReceiver || {}),
      },
      checkoutUrls: {
        ...DEFAULT_APP_CONFIG.checkoutUrls,
        ...(rows[0].config.checkoutUrls || {}),
      },
      plans: {
        free: {
          ...DEFAULT_APP_CONFIG.plans.free,
          ...(rows[0].config.plans?.free || {}),
        },
        pro_monthly: {
          ...DEFAULT_APP_CONFIG.plans.pro_monthly,
          ...(rows[0].config.plans?.pro_monthly || {}),
        },
        pro_yearly: {
          ...DEFAULT_APP_CONFIG.plans.pro_yearly,
          ...(rows[0].config.plans?.pro_yearly || {}),
        },
        organization: {
          ...DEFAULT_APP_CONFIG.plans.organization,
          ...(rows[0].config.plans?.organization || {}),
        },
      },
    };
  }
  return DEFAULT_APP_CONFIG;
}

export async function saveGlobalAppConfig(nextConfig: GlobalAppConfig): Promise<GlobalAppConfig> {
  const { db } = await getDbConnection();
  if (!db) {
    getInMemoryStore().appConfig = nextConfig;
    return nextConfig;
  }
  await db
    .insert(appSettings)
    .values({
      key: SETTINGS_KEY,
      config: nextConfig,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        config: nextConfig,
        updatedAt: new Date(),
      },
    });
  return getGlobalAppConfig();
}

/**
 * Computes real-time daily and monthly received PKR per receiving account
 * (`NayaPay`, `JazzCash`, `EasyPaisa`, or any account added by Owner) from pending + approved payments.
 */
export async function getReceivingAccountsWithUsage(): Promise<ReceivingWalletWithUsage[]> {
  const [config, conn] = await Promise.all([getGlobalAppConfig(), getDbConnection()]);
  const { db } = conn;
  const today = todayUtcString();
  const month = currentMonthUtcString();

  const accounts = [...(config.receivingAccounts || DEFAULT_RECEIVING_ACCOUNTS)].sort(
    (a, b) => a.priority - b.priority
  );

  const txList: {
    receivingAccountId: string;
    receivingProvider: string;
    amountPkr: number;
    status: string;
    dateIso: string;
  }[] = !db
    ? getInMemoryStore().subscriptionRequests.map((r) => ({
        receivingAccountId: r.receivingAccountId || "",
        receivingProvider: r.receivingProvider || r.paymentMethod || "NayaPay",
        amountPkr: Number(r.amountPkr || 0),
        status: r.status,
        dateIso: r.createdAt,
      }))
    : (await db.select().from(subscriptionRequests)).map((r) => ({
        receivingAccountId: r.receivingAccountId || "",
        receivingProvider: r.receivingProvider || r.paymentMethod || "NayaPay",
        amountPkr: Number(r.amountPkr || 0),
        status: r.status,
        dateIso: r.createdAt.toISOString(),
      }));

  return accounts.map((acc) => {
    let todaySum = 0;
    let monthSum = 0;

    for (const tx of txList) {
      if (tx.status === "rejected") continue;
      const matchesId = tx.receivingAccountId && tx.receivingAccountId === acc.id;
      const matchesProvider =
        !tx.receivingAccountId &&
        tx.receivingProvider.toLowerCase() === acc.provider.toLowerCase();
      if (!matchesId && !matchesProvider) continue;

      if (tx.dateIso.slice(0, 10) === today) {
        todaySum += tx.amountPkr;
      }
      if (tx.dateIso.slice(0, 7) === month) {
        monthSum += tx.amountPkr;
      }
    }

    const dailyLimit = Math.max(1, Number(acc.dailyLimitPkr || 50000));
    const monthlyLimit = Math.max(1, Number(acc.monthlyLimitPkr || 200000));
    const remainingTodayPkr = Math.max(0, dailyLimit - todaySum);
    const remainingMonthPkr = Math.max(0, monthlyLimit - monthSum);
    const limitReached = todaySum >= dailyLimit || monthSum >= monthlyLimit;

    return {
      ...acc,
      receivedTodayPkr: todaySum,
      receivedMonthPkr: monthSum,
      remainingTodayPkr,
      remainingMonthPkr,
      limitReached,
    };
  });
}

export async function resolveInitialUserRole(_email: string): Promise<"teacher" | "admin"> {
  return "teacher";
}

export async function getUserQuotaSnapshot(userId: string): Promise<UserQuotaSnapshot> {
  const [config, conn] = await Promise.all([getGlobalAppConfig(), getDbConnection()]);
  const { db } = conn;
  if (!db) {
    const u = getInMemoryStore().users.find((x) => x.id === userId);
    return buildQuotaSnapshot(u || { plan: "free", role: "teacher" }, config);
  }
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const u = rows[0];
  if (
    u &&
    u.plan !== "free" &&
    u.subscriptionStatus === "canceling_at_period_end" &&
    u.subscriptionRenewsAt &&
    Date.now() > u.subscriptionRenewsAt.getTime()
  ) {
    // Auto-revert expired canceled subscription cleanly to Free Starter
    await db
      .update(users)
      .set({
        plan: "free",
        autoRenew: false,
        subscriptionStatus: "free",
        subscriptionRenewsAt: null,
      })
      .where(eq(users.id, userId));
    return buildQuotaSnapshot({ ...u, plan: "free", subscriptionStatus: "free" }, config);
  }
  return buildQuotaSnapshot(u || { plan: "free", role: "teacher" }, config);
}

export async function updateUserAutoRenewSetting(
  userId: string,
  autoRenew: boolean
): Promise<UserQuotaSnapshot> {
  const { db } = await getDbConnection();
  if (!db) {
    const u = getInMemoryStore().users.find((x) => x.id === userId);
    if (u && u.plan && u.plan !== "free") {
      u.autoRenew = autoRenew;
      if (autoRenew && u.subscriptionStatus === "canceling_at_period_end") {
        u.subscriptionStatus = "active";
      }
    }
    return getUserQuotaSnapshot(userId);
  }

  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (rows[0] && rows[0].plan !== "free") {
    const nextStatus =
      autoRenew && rows[0].subscriptionStatus === "canceling_at_period_end"
        ? "active"
        : rows[0].subscriptionStatus;
    await db
      .update(users)
      .set({ autoRenew, subscriptionStatus: nextStatus })
      .where(eq(users.id, userId));
  }
  return getUserQuotaSnapshot(userId);
}

export async function cancelUserSubscription(
  userId: string,
  immediate: boolean
): Promise<UserQuotaSnapshot> {
  const { db } = await getDbConnection();
  if (!db) {
    const u = getInMemoryStore().users.find((x) => x.id === userId);
    if (u) {
      if (immediate || !u.subscriptionRenewsAt) {
        u.plan = "free";
        u.autoRenew = false;
        u.subscriptionStatus = "canceled";
        u.subscriptionRenewsAt = null;
      } else {
        u.autoRenew = false;
        u.subscriptionStatus = "canceling_at_period_end";
      }
    }
    return getUserQuotaSnapshot(userId);
  }

  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const u = rows[0];
  if (u) {
    if (immediate || !u.subscriptionRenewsAt) {
      await db
        .update(users)
        .set({
          plan: "free",
          autoRenew: false,
          subscriptionStatus: "canceled",
          subscriptionRenewsAt: null,
        })
        .where(eq(users.id, userId));
    } else {
      await db
        .update(users)
        .set({
          autoRenew: false,
          subscriptionStatus: "canceling_at_period_end",
        })
        .where(eq(users.id, userId));
    }
  }
  return getUserQuotaSnapshot(userId);
}

export async function consumeUserPageQuota(
  userId: string,
  pagesToConsume = 1
): Promise<{
  allowed: boolean;
  quota: UserQuotaSnapshot;
  error?: string;
}> {
  const [config, conn] = await Promise.all([getGlobalAppConfig(), getDbConnection()]);
  const { db } = conn;
  const today = todayUtcString();
  const month = currentMonthUtcString();

  if (!db) {
    const u = getInMemoryStore().users.find((x) => x.id === userId);
    if (!u) {
      return {
        allowed: false,
        quota: buildQuotaSnapshot({ plan: "free" }, config),
        error: "User session not found.",
      };
    }
    const before = buildQuotaSnapshot(u, config);
    if (u.role !== "admin" && before.remaining < pagesToConsume) {
      return {
        allowed: false,
        quota: before,
        error: before.isDailyLimited
          ? `You've used all ${before.limit} free page scans for today. Upgrade to Educator Pro ($${config.plans.pro_monthly.priceUsd}/mo) to keep scanning immediately.`
          : `You've reached your ${before.limit} pages/month limit on ${before.planLabel}. Upgrade your plan to scan more pages.`,
      };
    }
    u.dailyPagesUsed = (u.dailyResetDate === today ? u.dailyPagesUsed || 0 : 0) + pagesToConsume;
    u.dailyResetDate = today;
    u.monthlyPagesUsed =
      (u.monthlyResetMonth === month ? u.monthlyPagesUsed || 0 : 0) + pagesToConsume;
    u.monthlyResetMonth = month;
    return { allowed: true, quota: buildQuotaSnapshot(u, config) };
  }

  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const u = rows[0];
  if (!u) {
    return {
      allowed: false,
      quota: buildQuotaSnapshot({ plan: "free" }, config),
      error: "User account not found.",
    };
  }

  const before = buildQuotaSnapshot(u, config);
  if (u.role !== "admin" && before.remaining < pagesToConsume) {
    return {
      allowed: false,
      quota: before,
      error: before.isDailyLimited
        ? `You've reached your ${before.limit} free page scans for today. Upgrade to Educator Pro ($${config.plans.pro_monthly.priceUsd}/mo) to scan up to ${config.plans.pro_monthly.monthlyPageLimit.toLocaleString()} pages/month.`
        : `You've reached your ${before.limit.toLocaleString()} pages/month quota on ${before.planLabel}. Upgrade your plan to continue scanning.`,
    };
  }

  const nextDaily = (u.dailyResetDate === today ? u.dailyPagesUsed : 0) + pagesToConsume;
  const nextMonthly =
    (u.monthlyResetMonth === month ? u.monthlyPagesUsed : 0) + pagesToConsume;

  const charged = await db
    .update(users)
    .set({
      dailyPagesUsed: nextDaily,
      dailyResetDate: today,
      monthlyPagesUsed: nextMonthly,
      monthlyResetMonth: month,
    })
    .where(and(eq(users.id, userId), eq(users.dailyPagesUsed,u.dailyPagesUsed),
      eq(users.monthlyPagesUsed,u.monthlyPagesUsed), eq(users.dailyResetDate,u.dailyResetDate),
      eq(users.monthlyResetMonth,u.monthlyResetMonth))).returning();
  if (!charged.length) throw new RequestError(409);

  return {
    allowed: true,
    quota: buildQuotaSnapshot(
      {
        ...u,
        dailyPagesUsed: nextDaily,
        dailyResetDate: today,
        monthlyPagesUsed: nextMonthly,
        monthlyResetMonth: month,
      },
      config
    ),
  };
}

export async function checkout(plan: SubscriptionPlanId, annual: boolean) {
  if (plan === "free" || !["pro_monthly", "pro_yearly", "organization"].includes(plan)) throw new RequestError();
  const config = await getGlobalAppConfig();
  const usd = plan === "organization" && annual ? config.plans.organization.yearlyPriceUsd : config.plans[plan].priceUsd;
  const pkr = Math.round(usd * (config.paymentReceiver.usdToPkrRate || 278));
  const accounts = await getReceivingAccountsWithUsage();
  const account = accounts.find(w => w.enabled && w.accountNumber.trim() &&
    w.remainingTodayPkr >= pkr && w.remainingMonthPkr >= pkr);
  if (!account || !(pkr > 0)) throw new RequestError(409);
  const { id, provider, accountName, accountNumber, ibanOrNote } = account;
  const checkoutUrl = account.checkoutUrl || config.checkoutUrls[plan];
  return { id, provider, accountName, accountNumber, ibanOrNote, checkoutUrl, usd, pkr };
}

export async function createSubscriptionUpgradeRequest(params: {
  userId: string;
  userEmail: string;
  userName: string;
  requestedPlan: SubscriptionPlanId;
  annual?: boolean;
  amountUsd?: number;
  amountPkr?: number;
  paymentMethod?: string;
  receivingAccountId?: string;
  receivingProvider?: string;
  receivingAccountNumber?: string;
  autoRenewRequested?: boolean;
  transactionId?: string;
  senderAccount?: string;
  receiptUrl?: string;
  organizationName?: string;
  notes?: string;
}): Promise<{ id: string; routedTo: string }> {
  const id = `subreq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const target = await checkout(params.requestedPlan, params.annual === true);
  if (target.id !== params.receivingAccountId || params.amountPkr !== target.pkr ||
      params.amountUsd !== target.usd || !params.transactionId?.trim()) throw new RequestError(409);
  const { id: recvId, provider: recvProvider, accountNumber: recvNumber, usd: planUsd, pkr: planPkr } = target;
  const autoRenewReq =
    params.autoRenewRequested === undefined ? true : Boolean(params.autoRenewRequested);

  const { db } = await getDbConnection();
  if (!db) {
    getInMemoryStore().subscriptionRequests.unshift({
      id,
      userId: params.userId,
      userEmail: params.userEmail,
      userName: params.userName,
      requestedPlan: params.requestedPlan,
      amountUsd: planUsd,
      amountPkr: planPkr,
      paymentMethod: (params.paymentMethod || recvProvider).trim(),
      receivingAccountId: recvId,
      receivingProvider: recvProvider,
      receivingAccountNumber: recvNumber,
      autoRenewRequested: autoRenewReq,
      transactionId: (params.transactionId || "").trim(),
      senderAccount: (params.senderAccount || "").trim(),
      receiptUrl: (params.receiptUrl || "").trim(),
      organizationName: (params.organizationName || "").trim(),
      notes: (params.notes || "").trim(),
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    return { id, routedTo: `${recvProvider} (${recvNumber})` };
  }

  await db.insert(subscriptionRequests).values({
    id,
    userId: params.userId,
    userEmail: params.userEmail,
    userName: params.userName,
    requestedPlan: params.requestedPlan,
    annualBilling: params.requestedPlan === "organization" && params.annual === true,
    amountUsd: planUsd,
    amountPkr: planPkr,
    paymentMethod: (params.paymentMethod || recvProvider).trim(),
    receivingAccountId: recvId,
    receivingProvider: recvProvider,
    receivingAccountNumber: recvNumber,
    autoRenewRequested: autoRenewReq,
    transactionId: (params.transactionId || "").trim(),
    senderAccount: (params.senderAccount || "").trim(),
    receiptUrl: (params.receiptUrl || "").trim(),
    organizationName: (params.organizationName || "").trim(),
    notes: (params.notes || "").trim(),
    status: "pending",
    createdAt: new Date(),
  });
  return { id, routedTo: `${recvProvider} (${recvNumber})` };
}
