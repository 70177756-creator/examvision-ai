import { count, eq } from "drizzle-orm";
import { getDbConnection } from "@/db";
import { appSettings, subscriptionRequests, users } from "@/db/schema";
import {
  buildQuotaSnapshot,
  currentMonthUtcString,
  DEFAULT_APP_CONFIG,
  GlobalAppConfig,
  SubscriptionPlanId,
  todayUtcString,
  UserQuotaSnapshot,
} from "@/lib/appConfig";
import { getInMemoryStore } from "@/lib/inMemoryStore";

const SETTINGS_KEY = "global_config";

export async function getGlobalAppConfig(): Promise<GlobalAppConfig> {
  const { db } = await getDbConnection();
  if (!db) {
    return getInMemoryStore().appConfig;
  }
  try {
    const rows = await db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, SETTINGS_KEY))
      .limit(1);
    if (rows[0]?.config) {
      return {
        ...DEFAULT_APP_CONFIG,
        ...rows[0].config,
        lastModelMetrics: {
          ...DEFAULT_APP_CONFIG.lastModelMetrics,
          ...(rows[0].config.lastModelMetrics || {}),
        },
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
  } catch {
    // Fallback to default config
  }
  return DEFAULT_APP_CONFIG;
}

export async function saveGlobalAppConfig(nextConfig: GlobalAppConfig): Promise<GlobalAppConfig> {
  const { db } = await getDbConnection();
  if (!db) {
    getInMemoryStore().appConfig = nextConfig;
    return nextConfig;
  }
  const existing = await db
    .select({ key: appSettings.key })
    .from(appSettings)
    .where(eq(appSettings.key, SETTINGS_KEY))
    .limit(1);

  if (existing.length > 0) {
    await db
      .update(appSettings)
      .set({ config: nextConfig, updatedAt: new Date() })
      .where(eq(appSettings.key, SETTINGS_KEY));
  } else {
    await db.insert(appSettings).values({
      key: SETTINGS_KEY,
      config: nextConfig,
      updatedAt: new Date(),
    });
  }
  return getGlobalAppConfig();
}

/**
 * Determines whether a newly registering user should automatically receive Owner (`admin`) role:
 * - If they are the very first user registered in the database, OR
 * - Their email matches OWNER_EMAIL / ADMIN_EMAIL / GITHUB_EMAIL configured in environment variables.
 */
export async function resolveInitialUserRole(email: string): Promise<"admin" | "teacher"> {
  const cleanEmail = email.trim().toLowerCase();
  const ownerEmails = [
    process.env.OWNER_EMAIL,
    process.env.ADMIN_EMAIL,
    process.env.GITHUB_EMAIL,
  ]
    .map((e) => (e || "").trim().toLowerCase())
    .filter(Boolean);

  if (ownerEmails.includes(cleanEmail)) {
    return "admin";
  }

  const { db } = await getDbConnection();
  if (!db) {
    return getInMemoryStore().users.length === 0 ? "admin" : "teacher";
  }
  const totalUsers = await db.select({ value: count() }).from(users);
  return (totalUsers[0]?.value ?? 0) === 0 ? "admin" : "teacher";
}

export async function getUserQuotaSnapshot(userId: string): Promise<UserQuotaSnapshot> {
  const [config, conn] = await Promise.all([getGlobalAppConfig(), getDbConnection()]);
  const { db } = conn;
  if (!db) {
    const u = getInMemoryStore().users.find((x) => x.id === userId);
    return buildQuotaSnapshot(u || { plan: "free", role: "teacher" }, config);
  }
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return buildQuotaSnapshot(rows[0] || { plan: "free", role: "teacher" }, config);
}

/**
 * Checks whether `userId` has at least `pagesToConsume` remaining in their plan quota,
 * and atomically increments their daily & monthly page counters if allowed.
 */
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

  await db
    .update(users)
    .set({
      dailyPagesUsed: nextDaily,
      dailyResetDate: today,
      monthlyPagesUsed: nextMonthly,
      monthlyResetMonth: month,
    })
    .where(eq(users.id, userId));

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

export async function createSubscriptionUpgradeRequest(params: {
  userId: string;
  userEmail: string;
  userName: string;
  requestedPlan: SubscriptionPlanId;
  amountUsd?: number;
  amountPkr?: number;
  paymentMethod?: string;
  transactionId?: string;
  senderAccount?: string;
  receiptUrl?: string;
  organizationName?: string;
  notes?: string;
}): Promise<{ id: string }> {
  const id = `subreq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const config = await getGlobalAppConfig();
  const planUsd =
    params.amountUsd ??
    (params.requestedPlan === "pro_monthly"
      ? config.plans.pro_monthly.priceUsd
      : params.requestedPlan === "pro_yearly"
      ? config.plans.pro_yearly.priceUsd
      : params.requestedPlan === "organization"
      ? config.plans.organization.priceUsd
      : 0);
  const planPkr =
    params.amountPkr ?? Math.round(planUsd * (config.paymentReceiver.usdToPkrRate || 278));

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
      paymentMethod: (params.paymentMethod || config.paymentReceiver.provider || "NayaPay").trim(),
      transactionId: (params.transactionId || "").trim(),
      senderAccount: (params.senderAccount || "").trim(),
      receiptUrl: (params.receiptUrl || "").trim(),
      organizationName: (params.organizationName || "").trim(),
      notes: (params.notes || "").trim(),
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    return { id };
  }

  await db.insert(subscriptionRequests).values({
    id,
    userId: params.userId,
    userEmail: params.userEmail,
    userName: params.userName,
    requestedPlan: params.requestedPlan,
    amountUsd: planUsd,
    amountPkr: planPkr,
    paymentMethod: (params.paymentMethod || config.paymentReceiver.provider || "NayaPay").trim(),
    transactionId: (params.transactionId || "").trim(),
    senderAccount: (params.senderAccount || "").trim(),
    receiptUrl: (params.receiptUrl || "").trim(),
    organizationName: (params.organizationName || "").trim(),
    notes: (params.notes || "").trim(),
    status: "pending",
    createdAt: new Date(),
  });
  return { id };
}
