export type SubscriptionPlanId =
  | "free"
  | "pro_monthly"
  | "pro_yearly"
  | "organization";

export type PayerMethodId =
  | "nayapay"
  | "jazzcash"
  | "easypaisa"
  | "sadapay"
  | "bank_transfer"
  | "card_gpay";

export interface ReceivingWalletAccount {
  id: string;
  provider: string; // e.g. 'NayaPay' | 'JazzCash' | 'EasyPaisa' | 'SadaPay' | 'Bank Account' | 'Card / GPay'
  accountName: string;
  accountNumber: string;
  ibanOrNote?: string;
  checkoutUrl?: string; // Optional Stripe/LemonSqueezy/PayFast URL for Card & GPay
  dailyLimitPkr: number;
  monthlyLimitPkr: number;
  priority: number;
  enabled: boolean;
}

export interface ReceivingWalletWithUsage extends ReceivingWalletAccount {
  receivedTodayPkr: number;
  receivedMonthPkr: number;
  remainingTodayPkr: number;
  remainingMonthPkr: number;
  limitReached: boolean;
}

export interface GlobalAppConfig {
  announcementBanner: string;
  signupsEnabled: boolean;
  maintenanceMode: boolean;
  confidenceThreshold: number;
  googleClientId: string;
  preferSelfTrainedModelOnly: boolean;
  continualTrainingMode: boolean;
  lastModelTrainedAt: string;
  lastModelMetrics: {
    samplesTrained: number;
    teacherVerifiedCount: number;
    mae: number | null;
    r2: number | null;
  };
  paymentReceiver: {
    provider: string;
    accountName: string;
    accountNumber: string;
    usdToPkrRate: number;
    instructions: string;
  };
  receivingAccounts: ReceivingWalletAccount[];
  checkoutUrls: {
    pro_monthly: string;
    pro_yearly: string;
    organization: string;
  };
  plans: {
    free: {
      name: string;
      priceUsd: number;
      dailyPageLimit: number;
      tagline: string;
      features: string[];
    };
    pro_monthly: {
      name: string;
      priceUsd: number;
      monthlyPageLimit: number;
      tagline: string;
      features: string[];
    };
    pro_yearly: {
      name: string;
      priceUsd: number;
      monthlyEquivalentUsd: number;
      monthlyPageLimit: number;
      tagline: string;
      features: string[];
    };
    organization: {
      name: string;
      priceUsd: number;
      yearlyPriceUsd: number;
      monthlyPageLimit: number;
      includedSeats: number;
      tagline: string;
      features: string[];
    };
  };
}

export const DEFAULT_RECEIVING_ACCOUNTS: ReceivingWalletAccount[] = [
  {
    id: "recv-nayapay-1",
    provider: "NayaPay",
    accountName: "Muhammad Saim",
    accountNumber: "03288537102",
    ibanOrNote: "Accepts NayaPay, Raast & IBFT from all banks/wallets",
    dailyLimitPkr: 50000,
    monthlyLimitPkr: 200000,
    priority: 1,
    enabled: true,
  },
  {
    id: "recv-jazzcash-2",
    provider: "JazzCash",
    accountName: "Muhammad Saim",
    accountNumber: "03288537102",
    ibanOrNote: "Auto-failover #2 · Accepts JazzCash, Raast & IBFT",
    dailyLimitPkr: 50000,
    monthlyLimitPkr: 200000,
    priority: 2,
    enabled: true,
  },
  {
    id: "recv-easypaisa-3",
    provider: "EasyPaisa",
    accountName: "Muhammad Saim",
    accountNumber: "03288537102",
    ibanOrNote: "Auto-failover #3 · Accepts EasyPaisa, Raast & IBFT",
    dailyLimitPkr: 50000,
    monthlyLimitPkr: 200000,
    priority: 3,
    enabled: true,
  },
];

export const DEFAULT_APP_CONFIG: GlobalAppConfig = {
  announcementBanner: "",
  signupsEnabled: true,
  maintenanceMode: false,
  confidenceThreshold: 0.8,
  googleClientId: "",
  preferSelfTrainedModelOnly: true,
  continualTrainingMode: true,
  lastModelTrainedAt: "",
  lastModelMetrics: {
    samplesTrained: 2530,
    teacherVerifiedCount: 0,
    mae: 0.5177,
    r2: 0.4402,
  },
  paymentReceiver: {
    provider: "NayaPay",
    accountName: "Muhammad Saim",
    accountNumber: "03288537102",
    usdToPkrRate: 278,
    instructions:
      "Pay from EasyPaisa, JazzCash, NayaPay, SadaPay, any Bank App (Raast/IBFT), or Card/GPay to the active receiving account shown above, then enter your Transaction ID.",
  },
  receivingAccounts: DEFAULT_RECEIVING_ACCOUNTS,
  checkoutUrls: {
    pro_monthly: "",
    pro_yearly: "",
    organization: "",
  },
  plans: {
    free: {
      name: "Free Starter",
      priceUsd: 0,
      dailyPageLimit: 10,
      tagline: "Try daily paper scanning at zero cost",
      features: [
        "10 scanned pages per day (resets daily)",
        "All 4 question types (MCQ, Blank, Short, Math)",
        "Hands-free camera page-flip auto-scanner",
        "Student PDF marksheet downloads",
      ],
    },
    pro_monthly: {
      name: "Educator Pro",
      priceUsd: 10,
      monthlyPageLimit: 1200,
      tagline: "Built for individual teachers & tutors",
      features: [
        "1,200 scanned pages per month (~40 full class sets)",
        "No daily cap — grade whole midterms in one sitting",
        "Unlimited exams & custom marking schemes",
        "PDF Class Result Sheets & Excel (.xlsx) exports",
      ],
    },
    pro_yearly: {
      name: "Educator Pro Annual",
      priceUsd: 79,
      monthlyEquivalentUsd: 6.58,
      monthlyPageLimit: 1500,
      tagline: "Save 34% — best value for full academic years",
      features: [
        "1,500 scanned pages per month (18,000 pages/year)",
        "Priority handwriting reading & instant batch grading",
        "Full-year class performance & difficult-topic analytics",
        "All PDF & Excel (.xlsx) report exports included",
      ],
    },
    organization: {
      name: "School & Organization",
      priceUsd: 29,
      yearlyPriceUsd: 279,
      monthlyPageLimit: 6000,
      includedSeats: 15,
      tagline: "Complete department or school-wide grading",
      features: [
        "6,000 scanned pages per month shared pool",
        "Up to 15 teacher accounts included",
        "School-branded PDF marksheets & Excel result sheets",
        "Dedicated onboarding & priority administrative support",
      ],
    },
  },
};

export interface UserSubscriptionLifecycle {
  autoRenew: boolean;
  subscriptionStatus: "free" | "active" | "canceling_at_period_end" | "canceled";
  renewsAt: string | null;
  renewalDueSoon: boolean;
}

export interface UserQuotaSnapshot {
  plan: SubscriptionPlanId;
  planLabel: string;
  isDailyLimited: boolean;
  used: number;
  limit: number;
  remaining: number;
  periodLabel: string;
  lifecycle: UserSubscriptionLifecycle;
}

export function todayUtcString(): string {
  return new Date().toISOString().slice(0, 10);
}

export function currentMonthUtcString(): string {
  return new Date().toISOString().slice(0, 7);
}

/**
 * Smart Automatic Failover Router (Pure Client/Server Helper):
 * Picks the highest-priority enabled receiving account (`NayaPay` -> `JazzCash` -> `EasyPaisa` -> ...)
 * that has enough daily AND monthly receiving headroom for `amountPkr`.
 */
export function selectActiveReceivingWallet(
  wallets: ReceivingWalletWithUsage[],
  amountPkr: number
): ReceivingWalletWithUsage {
  const sorted = [...wallets].sort((a, b) => a.priority - b.priority);
  const enabled = sorted.filter((w) => w.enabled);
  const pool = enabled.length > 0 ? enabled : sorted;

  const withHeadroom = pool.find(
    (w) => w.remainingTodayPkr >= amountPkr && w.remainingMonthPkr >= amountPkr
  );
  if (withHeadroom) return withHeadroom;

  return (
    [...pool].sort((a, b) => b.remainingMonthPkr - a.remainingMonthPkr)[0] ||
    sorted[0] || {
      ...DEFAULT_RECEIVING_ACCOUNTS[0],
      receivedTodayPkr: 0,
      receivedMonthPkr: 0,
      remainingTodayPkr: DEFAULT_RECEIVING_ACCOUNTS[0].dailyLimitPkr,
      remainingMonthPkr: DEFAULT_RECEIVING_ACCOUNTS[0].monthlyLimitPkr,
      limitReached: false,
    }
  );
}

export function buildQuotaSnapshot(
  user: {
    plan?: string | null;
    role?: string | null;
    dailyPagesUsed?: number | null;
    dailyResetDate?: string | null;
    monthlyPagesUsed?: number | null;
    monthlyResetMonth?: string | null;
    customPageLimit?: number | null;
    autoRenew?: boolean | null;
    subscriptionStatus?: string | null;
    subscriptionRenewsAt?: Date | string | null;
  },
  config: GlobalAppConfig
): UserQuotaSnapshot {
  let rawPlan = (user.plan || "free") as SubscriptionPlanId;
  let plan: SubscriptionPlanId = rawPlan in config.plans ? rawPlan : "free";

  const renewsIso = user.subscriptionRenewsAt
    ? typeof user.subscriptionRenewsAt === "string"
      ? user.subscriptionRenewsAt
      : user.subscriptionRenewsAt.toISOString()
    : null;

  const nowMs = Date.now();
  const renewsMs = renewsIso ? new Date(renewsIso).getTime() : null;

  // If canceled subscription has passed its end-of-period date, revert cleanly to Free Starter
  if (
    plan !== "free" &&
    user.subscriptionStatus === "canceling_at_period_end" &&
    renewsMs &&
    nowMs > renewsMs
  ) {
    plan = "free";
    rawPlan = "free";
  }

  const autoRenew =
    plan === "free" ? false : user.autoRenew === undefined || user.autoRenew === null ? true : Boolean(user.autoRenew);

  const subStatus: UserSubscriptionLifecycle["subscriptionStatus"] =
    plan === "free"
      ? "free"
      : user.subscriptionStatus === "canceling_at_period_end"
      ? "canceling_at_period_end"
      : "active";

  const renewalDueSoon = Boolean(
    plan !== "free" &&
      autoRenew &&
      renewsMs &&
      renewsMs - nowMs <= 5 * 24 * 60 * 60 * 1000
  );

  const lifecycle: UserSubscriptionLifecycle = {
    autoRenew,
    subscriptionStatus: subStatus,
    renewsAt: plan === "free" ? null : renewsIso,
    renewalDueSoon,
  };

  const today = todayUtcString();
  const month = currentMonthUtcString();
  const dailyUsed = user.dailyResetDate === today ? Number(user.dailyPagesUsed || 0) : 0;
  const monthlyUsed =
    user.monthlyResetMonth === month ? Number(user.monthlyPagesUsed || 0) : 0;

  if (user.role === "admin") {
    return {
      plan,
      planLabel: "Owner / Unlimited",
      isDailyLimited: false,
      used: monthlyUsed,
      limit: 999999,
      remaining: 999999,
      periodLabel: "unlimited owner access",
      lifecycle,
    };
  }

  if (plan === "free") {
    const limit =
      user.customPageLimit && user.customPageLimit > 0
        ? user.customPageLimit
        : config.plans.free.dailyPageLimit;
    return {
      plan: "free",
      planLabel: config.plans.free.name,
      isDailyLimited: true,
      used: dailyUsed,
      limit,
      remaining: Math.max(0, limit - dailyUsed),
      periodLabel: "today",
      lifecycle,
    };
  }

  const planMeta = config.plans[plan];
  const limit =
    user.customPageLimit && user.customPageLimit > 0
      ? user.customPageLimit
      : planMeta.monthlyPageLimit;

  return {
    plan,
    planLabel: planMeta.name,
    isDailyLimited: false,
    used: monthlyUsed,
    limit,
    remaining: Math.max(0, limit - monthlyUsed),
    periodLabel: "this month",
    lifecycle,
  };
}
