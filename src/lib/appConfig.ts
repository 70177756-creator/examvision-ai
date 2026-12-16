export type SubscriptionPlanId =
  | "free"
  | "pro_monthly"
  | "pro_yearly"
  | "organization";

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
      "Send the exact amount via NayaPay (or Raast / IBFT from any bank, JazzCash, EasyPaisa, or SadaPay to NayaPay), then enter your Transaction ID below.",
  },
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

export interface UserQuotaSnapshot {
  plan: SubscriptionPlanId;
  planLabel: string;
  isDailyLimited: boolean;
  used: number;
  limit: number;
  remaining: number;
  periodLabel: string;
}

export function todayUtcString(): string {
  return new Date().toISOString().slice(0, 10);
}

export function currentMonthUtcString(): string {
  return new Date().toISOString().slice(0, 7);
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
  },
  config: GlobalAppConfig
): UserQuotaSnapshot {
  const rawPlan = (user.plan || "free") as SubscriptionPlanId;
  const plan: SubscriptionPlanId = rawPlan in config.plans ? rawPlan : "free";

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
  };
}
