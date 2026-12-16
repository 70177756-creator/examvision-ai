"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  Check,
  Copy,
  CreditCard,
  Crown,
  ExternalLink,
  ImagePlus,
  Landmark,
  RefreshCw,
  Smartphone,
  Sparkles,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import {
  PayerMethodId,
  selectActiveReceivingWallet,
  SubscriptionPlanId,
} from "@/lib/appConfig";
import {
  useAnimatedNumber,
  useVintraModalEntrance,
  useVintraRiseIn,
} from "@/lib/motion";

const BUYER_PAYMENT_METHODS: {
  id: PayerMethodId;
  label: string;
  sub: string;
  badgeColor: string;
  placeholderTid: string;
  placeholderSender: string;
}[] = [
  {
    id: "easypaisa",
    label: "EasyPaisa",
    sub: "Mobile Wallet / Raast",
    badgeColor: "bg-emerald-500/15 text-emerald-700 border-emerald-300",
    placeholderTid: "e.g. EP-39482017492",
    placeholderSender: "Your EasyPaisa number (03xx-xxxxxxx)",
  },
  {
    id: "jazzcash",
    label: "JazzCash",
    sub: "Mobile Wallet / Raast",
    badgeColor: "bg-amber-500/15 text-amber-800 border-amber-300",
    placeholderTid: "e.g. TID-0294817263",
    placeholderSender: "Your JazzCash number (03xx-xxxxxxx)",
  },
  {
    id: "nayapay",
    label: "NayaPay",
    sub: "Instant Wallet Transfer",
    badgeColor: "bg-orange-500/15 text-orange-700 border-orange-300",
    placeholderTid: "e.g. NP-849201743",
    placeholderSender: "Your NayaPay ID or number",
  },
  {
    id: "sadapay",
    label: "SadaPay",
    sub: "Instant Raast / IBFT",
    badgeColor: "bg-teal-500/15 text-teal-700 border-teal-300",
    placeholderTid: "e.g. SP-73920184",
    placeholderSender: "Your SadaPay number / name",
  },
  {
    id: "bank_transfer",
    label: "Bank Account",
    sub: "HBL, Meezan, UBL, Raast",
    badgeColor: "bg-blue-500/15 text-blue-700 border-blue-300",
    placeholderTid: "e.g. RAAST-99381726",
    placeholderSender: "Bank name & sender title",
  },
  {
    id: "card_gpay",
    label: "GPay / Card",
    sub: "Google Pay · Visa · Mastercard",
    badgeColor: "bg-indigo-500/15 text-indigo-700 border-indigo-300",
    placeholderTid: "e.g. Receipt / Reference ID",
    placeholderSender: "Cardholder name or email",
  },
];

export function PricingPlansView() {
  const {
    appConfig,
    receivingWallets,
    quota,
    currentUser,
    requestPlanUpgrade,
    toggleAutoRenew,
    cancelSubscription,
    notify,
  } = useExamVision();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const cancelModalRef = useRef<HTMLDivElement | null>(null);

  const [selectedPlanModal, setSelectedPlanModal] = useState<SubscriptionPlanId | null>(
    null
  );
  const [orgBillingCycle, setOrgBillingCycle] = useState<"monthly" | "yearly">("monthly");
  const [selectedBuyerMethod, setSelectedBuyerMethod] =
    useState<PayerMethodId>("easypaisa");
  const [autoRenewAtCheckout, setAutoRenewAtCheckout] = useState(true);

  const [senderAccount, setSenderAccount] = useState("");
  const [transactionId, setTransactionId] = useState("");
  const [receiptDataUrl, setReceiptDataUrl] = useState("");
  const [orgName, setOrgName] = useState(currentUser?.department || "");
  const [notes, setNotes] = useState("");
  const [copiedNum, setCopiedNum] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);

  useVintraRiseIn(containerRef, []);
  useVintraModalEntrance(modalRef, Boolean(selectedPlanModal));
  useVintraModalEntrance(cancelModalRef, cancelModalOpen);

  const activePlan = quota?.plan || "free";
  const lifecycle = quota?.lifecycle;
  const isOwner = currentUser?.role === "admin";
  const usedCount = useAnimatedNumber(quota?.used ?? 0, 700, 0);
  const usagePct =
    quota && quota.limit > 0 && !isOwner
      ? Math.min(100, Math.round((quota.used / quota.limit) * 100))
      : 0;

  const { plans, paymentReceiver } = appConfig;
  const pkrRate = paymentReceiver?.usdToPkrRate || 278;

  const getPlanPricing = (planId: SubscriptionPlanId) => {
    const usd =
      planId === "pro_monthly"
        ? plans.pro_monthly.priceUsd
        : planId === "pro_yearly"
        ? plans.pro_yearly.priceUsd
        : planId === "organization"
        ? orgBillingCycle === "yearly"
          ? plans.organization.yearlyPriceUsd
          : plans.organization.priceUsd
        : 0;
    const pkr = Math.round(usd * pkrRate);
    const title =
      planId === "pro_monthly"
        ? `${plans.pro_monthly.name} (Monthly)`
        : planId === "pro_yearly"
        ? `${plans.pro_yearly.name} (Annual)`
        : `${plans.organization.name} (${
            orgBillingCycle === "yearly" ? "Annual" : "Monthly"
          })`;
    return { usd, pkr, title };
  };

  const modalPricing = selectedPlanModal ? getPlanPricing(selectedPlanModal) : null;

  // Smart Automatic Wallet Failover: picks #1 NayaPay -> shifts to #2 JazzCash -> shifts to #3 EasyPaisa automatically when daily/monthly limits hit
  const routedReceivingWallet = useMemo(() => {
    return selectActiveReceivingWallet(receivingWallets, modalPricing?.pkr || 2780);
  }, [receivingWallets, modalPricing?.pkr]);

  const activeMethodMeta =
    BUYER_PAYMENT_METHODS.find((m) => m.id === selectedBuyerMethod) ||
    BUYER_PAYMENT_METHODS[0];

  const cardGatewayUrl = useMemo(() => {
    if (!selectedPlanModal || selectedPlanModal === "free") return "";
    if (routedReceivingWallet.checkoutUrl?.startsWith("http")) {
      return routedReceivingWallet.checkoutUrl;
    }
    const planLink =
      selectedPlanModal === "pro_monthly"
        ? appConfig.checkoutUrls.pro_monthly
        : selectedPlanModal === "pro_yearly"
        ? appConfig.checkoutUrls.pro_yearly
        : appConfig.checkoutUrls.organization;
    return planLink?.startsWith("http") ? planLink : "";
  }, [selectedPlanModal, routedReceivingWallet, appConfig.checkoutUrls]);

  const handleChoosePlan = (planId: SubscriptionPlanId) => {
    if (planId === "free") return;
    setAutoRenewAtCheckout(true);
    setSelectedPlanModal(planId);
  };

  const handleCopyAccount = async () => {
    try {
      await navigator.clipboard.writeText(routedReceivingWallet.accountNumber);
      setCopiedNum(true);
      notify(
        `Copied ${routedReceivingWallet.provider} receiving account ${routedReceivingWallet.accountNumber}`
      );
      setTimeout(() => setCopiedNum(false), 2500);
    } catch {
      // clipboard blocked
    }
  };

  const handleReceiptFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") {
        setReceiptDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlanModal || !modalPricing) return;
    if (!transactionId.trim()) {
      notify("Please enter your Transaction / Reference ID.");
      return;
    }
    const cycleNote =
      selectedPlanModal === "organization" && orgBillingCycle === "yearly"
        ? "[Yearly School Billing] "
        : "";
    setSubmitting(true);
    const ok = await requestPlanUpgrade({
      requestedPlan: selectedPlanModal,
      amountUsd: modalPricing.usd,
      amountPkr: modalPricing.pkr,
      paymentMethod: activeMethodMeta.label,
      receivingAccountId: routedReceivingWallet.id,
      receivingProvider: routedReceivingWallet.provider,
      receivingAccountNumber: routedReceivingWallet.accountNumber,
      autoRenewRequested: autoRenewAtCheckout,
      transactionId: transactionId.trim(),
      senderAccount: senderAccount.trim(),
      receiptUrl: receiptDataUrl,
      organizationName: orgName,
      notes: `${cycleNote}${notes}`.trim(),
    });
    setSubmitting(false);
    if (ok) {
      setSelectedPlanModal(null);
      setTransactionId("");
      setSenderAccount("");
      setReceiptDataUrl("");
      setNotes("");
    }
  };

  const handleToggleAutoRenew = async () => {
    if (!lifecycle) return;
    setLifecycleBusy(true);
    try {
      await toggleAutoRenew(!lifecycle.autoRenew);
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleConfirmCancel = async (immediate: boolean) => {
    setLifecycleBusy(true);
    try {
      await cancelSubscription(immediate);
      setCancelModalOpen(false);
    } finally {
      setLifecycleBusy(false);
    }
  };

  const formattedRenewsAt = lifecycle?.renewsAt
    ? new Date(lifecycle.renewsAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : null;

  return (
    <div ref={containerRef} className="flex flex-col gap-6">
      {/* Current Usage & Plan Summary Card */}
      <section
        data-vintra-rise
        className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-6 shadow-sm flex flex-col gap-5"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-light-secondary-container text-light-primary text-xs font-bold">
                Current Plan: {quota?.planLabel || "Free Starter"}
              </span>
              {isOwner && (
                <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
                  Owner Unlimited
                </span>
              )}
              {activePlan !== "free" && lifecycle && (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                    lifecycle.subscriptionStatus === "canceling_at_period_end"
                      ? "bg-amber-100 text-amber-800"
                      : lifecycle.autoRenew
                      ? "bg-emerald-100 text-light-emerald"
                      : "bg-slate-100 text-slate-700"
                  }`}
                >
                  {lifecycle.subscriptionStatus === "canceling_at_period_end"
                    ? `Cancels ${formattedRenewsAt || "at period end"}`
                    : lifecycle.autoRenew
                    ? "Auto-Renewal ON"
                    : "Auto-Renewal OFF"}
                </span>
              )}
            </div>
            <h2 className="font-headline text-xl font-bold text-light-on-surface">
              Simple, educator-friendly plans that scale with your classes
            </h2>
            <p className="text-sm text-light-on-surface-variant max-w-2xl">
              Every account includes{" "}
              <strong>{plans.free.dailyPageLimit} free page scans per day</strong>. Pay
              easily from{" "}
              <strong>
                EasyPaisa, JazzCash, NayaPay, SadaPay, Bank Account, Google Pay, or Card
              </strong>{" "}
              — with flexible auto-renewal and 1-click cancellation anytime.
            </p>
          </div>

          <div className="min-w-[240px] bg-light-surface-container-low border border-light-outline-variant rounded-md p-4 flex flex-col gap-2">
            <div className="flex items-baseline justify-between text-xs font-semibold">
              <span className="text-light-on-surface-variant">
                Pages scanned {quota?.periodLabel || "today"}
              </span>
              <span className="font-mono font-bold text-light-on-surface tabular-nums">
                {isOwner
                  ? `${usedCount} / ∞`
                  : `${usedCount} / ${(quota?.limit ?? 10).toLocaleString()}`}
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-light-surface-container-highest overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  usagePct >= 90
                    ? "bg-light-error"
                    : usagePct >= 70
                    ? "bg-amber-500"
                    : "bg-light-primary"
                }`}
                style={{ width: isOwner ? "12%" : `${Math.max(4, usagePct)}%` }}
              />
            </div>
            <span className="text-[11px] text-light-on-surface-variant">
              {isOwner
                ? "Unrestricted owner scanning enabled"
                : `${(quota?.remaining ?? 10).toLocaleString()} pages remaining ${
                    quota?.periodLabel || "today"
                  }`}
            </span>
          </div>
        </div>

        {/* Active Subscription Lifecycle Controls (Auto-Renewal Toggle + Renew + Cancel Subscription) */}
        {activePlan !== "free" && lifecycle && (
          <div className="pt-4 border-t border-light-outline-variant flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2 text-xs text-light-on-surface">
                <CalendarClock className="w-4 h-4 text-light-primary" />
                <span>
                  {lifecycle.subscriptionStatus === "canceling_at_period_end" ? (
                    <>
                      Access remains active until{" "}
                      <strong>{formattedRenewsAt || "end of billing cycle"}</strong>, then
                      switches to Free Starter.
                    </>
                  ) : formattedRenewsAt ? (
                    <>
                      {lifecycle.autoRenew ? "Next renewal date:" : "Current cycle ends:"}{" "}
                      <strong>{formattedRenewsAt}</strong>
                    </>
                  ) : (
                    <>Active paid subscription</>
                  )}
                </span>
              </div>

              {/* Auto-Renewal Toggle Switch */}
              <button
                type="button"
                disabled={lifecycleBusy}
                onClick={handleToggleAutoRenew}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-light-outline-variant bg-light-surface-container-low hover:bg-light-surface-container text-xs font-semibold transition-colors disabled:opacity-60"
              >
                <span
                  className={`w-7 h-4 rounded-full relative transition-colors ${
                    lifecycle.autoRenew ? "bg-light-emerald" : "bg-slate-300"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform ${
                      lifecycle.autoRenew ? "left-3.5" : "left-0.5"
                    }`}
                  />
                </span>
                <span>Auto-Renewal: {lifecycle.autoRenew ? "ON" : "OFF"}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {lifecycle.renewalDueSoon && (
                <button
                  type="button"
                  onClick={() => handleChoosePlan(activePlan)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-light-emerald text-white text-xs font-semibold shadow-xs"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Complete Renewal Now</span>
                </button>
              )}

              {lifecycle.subscriptionStatus === "canceling_at_period_end" ? (
                <button
                  type="button"
                  disabled={lifecycleBusy}
                  onClick={() => toggleAutoRenew(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-light-primary text-white text-xs font-semibold shadow-xs"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Resume Subscription</span>
                </button>
              ) : null}

              <button
                type="button"
                disabled={lifecycleBusy}
                onClick={() => setCancelModalOpen(true)}
                className="px-3 py-1.5 rounded border border-red-200 text-light-error hover:bg-red-50 text-xs font-semibold transition-colors"
              >
                Cancel Subscription
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Supported Payment Methods Banner */}
      <section
        data-vintra-rise
        data-vintra-delay="45"
        className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md px-5 py-3.5 shadow-xs flex flex-wrap items-center justify-between gap-3"
      >
        <span className="text-xs font-bold text-light-on-surface flex items-center gap-2">
          <Wallet className="w-4 h-4 text-light-emerald" />
          <span>Accepted Payment Options:</span>
        </span>
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
          {BUYER_PAYMENT_METHODS.map((pm) => (
            <span
              key={pm.id}
              className={`px-2.5 py-1 rounded-full border ${pm.badgeColor}`}
            >
              {pm.label}
            </span>
          ))}
        </div>
      </section>

      {/* 4 Pricing Tier Cards */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        {/* 1. Free Starter */}
        <article
          data-vintra-rise
          data-vintra-delay="70"
          className={`vintra-glass-card rounded-md p-6 border flex flex-col justify-between gap-6 bg-light-surface-container-lowest ${
            activePlan === "free" && !isOwner
              ? "border-2 border-light-primary shadow-md"
              : "border-light-outline-variant shadow-sm"
          }`}
        >
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-light-on-surface">
                {plans.free.name}
              </span>
              <Sparkles className="w-4 h-4 text-light-primary" />
            </div>
            <div className="flex items-baseline gap-1">
              <span className="font-headline text-4xl font-bold tabular-nums">
                ${plans.free.priceUsd}
              </span>
              <span className="text-xs text-light-on-surface-variant">/ forever</span>
            </div>
            <p className="text-xs text-light-on-surface-variant">{plans.free.tagline}</p>

            <div className="px-3 py-2 rounded bg-light-surface-container-low text-xs font-semibold text-light-on-surface">
              {plans.free.dailyPageLimit} pages / day
            </div>

            <ul className="flex flex-col gap-2.5 text-xs text-light-on-surface-variant">
              {plans.free.features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-light-emerald shrink-0 mt-0.5" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </div>

          <button
            type="button"
            disabled
            className="w-full py-2.5 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant text-xs font-semibold"
          >
            {activePlan === "free" ? "Current Plan" : "Included Free"}
          </button>
        </article>

        {/* 2. Educator Pro Monthly ($10/mo) */}
        <article
          data-vintra-rise
          data-vintra-delay="130"
          className={`vintra-glass-card rounded-md p-6 border flex flex-col justify-between gap-6 bg-light-surface-container-lowest ${
            activePlan === "pro_monthly"
              ? "border-2 border-light-primary shadow-md"
              : "border-light-outline-variant shadow-sm"
          }`}
        >
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-light-on-surface">
                {plans.pro_monthly.name}
              </span>
              <Zap className="w-4 h-4 text-light-primary" />
            </div>
            <div className="flex flex-col">
              <div className="flex items-baseline gap-1">
                <span className="font-headline text-4xl font-bold tabular-nums">
                  ${plans.pro_monthly.priceUsd}
                </span>
                <span className="text-xs text-light-on-surface-variant">/ month</span>
              </div>
              <span className="text-[11px] font-semibold text-light-on-surface-variant">
                ≈ Rs. {Math.round(plans.pro_monthly.priceUsd * pkrRate).toLocaleString()} ·
                Wallets / Bank / Card
              </span>
            </div>
            <p className="text-xs text-light-on-surface-variant">
              {plans.pro_monthly.tagline}
            </p>

            <div className="px-3 py-2 rounded bg-light-secondary-container/70 text-xs font-bold text-light-primary">
              {plans.pro_monthly.monthlyPageLimit.toLocaleString()} pages / month
            </div>

            <ul className="flex flex-col gap-2.5 text-xs text-light-on-surface-variant">
              {plans.pro_monthly.features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-light-emerald shrink-0 mt-0.5" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </div>

          <button
            type="button"
            onClick={() => handleChoosePlan("pro_monthly")}
            className="w-full py-2.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-xs font-semibold shadow-sm transition-colors"
          >
            {activePlan === "pro_monthly"
              ? "Extend / Renew Pro"
              : `Buy Pro · $${plans.pro_monthly.priceUsd}/mo`}
          </button>
        </article>

        {/* 3. Educator Pro Annual ($79/yr) */}
        <article
          data-vintra-rise
          data-vintra-delay="190"
          className="vintra-glass-card rounded-md p-6 border-2 border-light-primary bg-light-surface-container-lowest shadow-md flex flex-col justify-between gap-6 relative"
        >
          <span className="absolute -top-3 right-4 px-2.5 py-0.5 rounded-full bg-light-primary text-white text-[10px] font-bold uppercase tracking-wider shadow-xs">
            Most Popular · Save 34%
          </span>

          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-light-on-surface">
                {plans.pro_yearly.name}
              </span>
              <Crown className="w-4 h-4 text-amber-500" />
            </div>
            <div className="flex flex-col">
              <div className="flex items-baseline gap-1">
                <span className="font-headline text-4xl font-bold tabular-nums">
                  ${plans.pro_yearly.priceUsd}
                </span>
                <span className="text-xs text-light-on-surface-variant">/ year</span>
              </div>
              <span className="text-[11px] font-semibold text-light-emerald">
                Just ${plans.pro_yearly.monthlyEquivalentUsd.toFixed(2)}/mo · Rs.{" "}
                {Math.round(plans.pro_yearly.priceUsd * pkrRate).toLocaleString()}
              </span>
            </div>
            <p className="text-xs text-light-on-surface-variant">
              {plans.pro_yearly.tagline}
            </p>

            <div className="px-3 py-2 rounded bg-emerald-50 border border-emerald-200 text-xs font-bold text-light-emerald">
              {plans.pro_yearly.monthlyPageLimit.toLocaleString()} pages / month
            </div>

            <ul className="flex flex-col gap-2.5 text-xs text-light-on-surface-variant">
              {plans.pro_yearly.features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-light-emerald shrink-0 mt-0.5" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </div>

          <button
            type="button"
            onClick={() => handleChoosePlan("pro_yearly")}
            className="w-full py-2.5 rounded bg-light-emerald text-white hover:opacity-95 text-xs font-semibold shadow-sm transition-opacity"
          >
            {activePlan === "pro_yearly"
              ? "Extend / Renew Annual"
              : `Buy Annual · $${plans.pro_yearly.priceUsd}/yr`}
          </button>
        </article>

        {/* 4. School & Organization ($29/mo or $279/yr) */}
        <article
          data-vintra-rise
          data-vintra-delay="250"
          className="vintra-glass-card rounded-md p-6 border border-slate-800 bg-sidebar text-on-sidebar shadow-md flex flex-col justify-between gap-6"
        >
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white">
                {plans.organization.name}
              </span>
              <Building2 className="w-4 h-4 text-sky-400" />
            </div>

            <div className="inline-flex self-start rounded-full bg-sidebar-surface border border-slate-700 p-0.5 text-[10px] font-bold">
              <button
                type="button"
                onClick={() => setOrgBillingCycle("monthly")}
                className={`px-2.5 py-0.5 rounded-full transition-colors ${
                  orgBillingCycle === "monthly"
                    ? "bg-light-primary text-white"
                    : "text-sidebar-muted"
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setOrgBillingCycle("yearly")}
                className={`px-2.5 py-0.5 rounded-full transition-colors ${
                  orgBillingCycle === "yearly"
                    ? "bg-emerald-500 text-slate-950"
                    : "text-sidebar-muted"
                }`}
              >
                Yearly (Save 20%)
              </button>
            </div>

            <div className="flex flex-col">
              <div className="flex items-baseline gap-1">
                <span className="font-headline text-4xl font-bold text-white tabular-nums">
                  $
                  {orgBillingCycle === "yearly"
                    ? plans.organization.yearlyPriceUsd
                    : plans.organization.priceUsd}
                </span>
                <span className="text-xs text-sidebar-muted">
                  / {orgBillingCycle === "yearly" ? "year" : "month"}
                </span>
              </div>
              <span className="text-[11px] font-semibold text-sky-300">
                ≈ Rs.{" "}
                {Math.round(
                  (orgBillingCycle === "yearly"
                    ? plans.organization.yearlyPriceUsd
                    : plans.organization.priceUsd) * pkrRate
                ).toLocaleString()}{" "}
                · {orgBillingCycle === "yearly" ? "Annual school license" : `or $${plans.organization.yearlyPriceUsd}/yr`}
              </span>
            </div>
            <p className="text-xs text-sidebar-muted">{plans.organization.tagline}</p>

            <div className="px-3 py-2 rounded bg-sidebar-surface border border-slate-700 text-xs font-bold text-sky-300">
              {plans.organization.monthlyPageLimit.toLocaleString()} pages/mo ·{" "}
              {plans.organization.includedSeats} teachers
            </div>

            <ul className="flex flex-col gap-2.5 text-xs text-on-sidebar-surface">
              {plans.organization.features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </div>

          <button
            type="button"
            onClick={() => handleChoosePlan("organization")}
            className="w-full py-2.5 rounded bg-light-primary-container text-white hover:bg-blue-500 text-xs font-semibold shadow-sm transition-colors"
          >
            {activePlan === "organization"
              ? "Extend / Renew School Plan"
              : "Buy School Plan"}
          </button>
        </article>
      </section>

      {/* Multi-Method Checkout Modal with Smart Receiving Wallet Failover */}
      {selectedPlanModal && modalPricing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4">
          <div
            ref={modalRef}
            className="bg-white rounded-lg border border-light-outline-variant shadow-2xl max-w-xl w-full p-6 flex flex-col gap-4 max-h-[93vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-light-emerald">
                  Instant Multi-Option Checkout
                </span>
                <h3 className="font-headline text-lg font-bold text-light-on-surface">
                  {modalPricing.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPlanModal(null)}
                className="p-1 rounded text-light-on-surface-variant hover:bg-light-surface-container-low"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Step 1: Buyer Chooses What They Want to Pay From */}
            <div className="flex flex-col gap-2">
              <label className="text-xs font-bold text-light-on-surface">
                1. Choose Your Payment Method
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {BUYER_PAYMENT_METHODS.map((pm) => {
                  const active = selectedBuyerMethod === pm.id;
                  return (
                    <button
                      key={pm.id}
                      type="button"
                      onClick={() => setSelectedBuyerMethod(pm.id)}
                      className={`p-2.5 rounded-md border text-left transition-all flex flex-col gap-0.5 ${
                        active
                          ? "border-2 border-light-primary bg-light-secondary-container/40 shadow-xs"
                          : "border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container-low"
                      }`}
                    >
                      <span className="text-xs font-bold text-light-on-surface flex items-center justify-between">
                        <span>{pm.label}</span>
                        {pm.id === "card_gpay" ? (
                          <CreditCard className="w-3.5 h-3.5 text-light-primary" />
                        ) : pm.id === "bank_transfer" ? (
                          <Landmark className="w-3.5 h-3.5 text-light-primary" />
                        ) : (
                          <Smartphone className="w-3.5 h-3.5 text-light-emerald" />
                        )}
                      </span>
                      <span className="text-[10px] text-light-on-surface-variant truncate">
                        {pm.sub}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 2: Smart Auto-Routed Receiving Account Card (NayaPay -> JazzCash -> EasyPaisa auto-shift) */}
            <div className="rounded-md bg-sidebar text-on-sidebar p-4 border border-slate-700 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
                  <Wallet className="w-4 h-4" />
                  <span>
                    Send from {activeMethodMeta.label} → {routedReceivingWallet.provider}
                  </span>
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-mono text-xs font-bold">
                  ${modalPricing.usd} USD · Rs. {modalPricing.pkr.toLocaleString()}
                </span>
              </div>

              {selectedBuyerMethod === "card_gpay" && cardGatewayUrl ? (
                <div className="bg-sidebar-surface p-3.5 rounded border border-slate-700/80 flex flex-col gap-2.5">
                  <p className="text-xs text-on-sidebar-surface">
                    Click below to pay securely with{" "}
                    <strong>Google Pay, Visa, or Mastercard</strong>, then paste your
                    receipt reference below:
                  </p>
                  <a
                    href={cardGatewayUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold transition-colors"
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>Pay ${modalPricing.usd} with Google Pay / Card</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-sidebar-surface p-3 rounded border border-slate-700/80">
                <div className="flex flex-col">
                  <span className="text-[10px] uppercase tracking-wider text-sidebar-muted">
                    Receiving Wallet &amp; Title
                  </span>
                  <span className="text-sm font-bold text-white">
                    {routedReceivingWallet.provider} · {routedReceivingWallet.accountName}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-col">
                    <span className="text-[10px] uppercase tracking-wider text-sidebar-muted">
                      {routedReceivingWallet.provider} / Raast Number
                    </span>
                    <span className="text-sm font-mono font-bold text-sky-300">
                      {routedReceivingWallet.accountNumber}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyAccount}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-slate-700 hover:bg-slate-600 text-white text-[11px] font-semibold transition-colors"
                  >
                    {copiedNum ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-sidebar-muted leading-relaxed">
                {selectedBuyerMethod === "card_gpay" ? (
                  <>
                    Using a Debit/Credit Card or GPay-linked bank app? Send{" "}
                    <strong className="text-white">
                      Rs. {modalPricing.pkr.toLocaleString()}
                    </strong>{" "}
                    via instant card transfer / IBFT / Raast to{" "}
                    <strong className="text-emerald-300">
                      {routedReceivingWallet.provider} ({routedReceivingWallet.accountNumber}{" "}
                      · {routedReceivingWallet.accountName})
                    </strong>{" "}
                    and paste your reference ID below.
                  </>
                ) : (
                  <>
                    Open your <strong className="text-white">{activeMethodMeta.label}</strong>{" "}
                    app, select{" "}
                    <strong className="text-emerald-300">
                      {activeMethodMeta.label.toLowerCase() ===
                      routedReceivingWallet.provider.toLowerCase()
                        ? `${routedReceivingWallet.provider} Transfer`
                        : `Send Money → Raast / IBFT → ${routedReceivingWallet.provider}`}
                    </strong>
                    , transfer{" "}
                    <strong className="text-white">
                      Rs. {modalPricing.pkr.toLocaleString()}
                    </strong>{" "}
                    to{" "}
                    <strong className="text-sky-300">
                      {routedReceivingWallet.accountNumber} ({routedReceivingWallet.accountName})
                    </strong>
                    , and enter your Transaction ID below.
                  </>
                )}
              </p>
            </div>

            {/* Step 3: Verification & Auto-Renewal Form */}
            <form onSubmit={handleSubmitRequest} className="flex flex-col gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-semibold">
                    Transaction / Reference ID *
                  </label>
                  <input
                    type="text"
                    required
                    value={transactionId}
                    onChange={(e) => setTransactionId(e.target.value)}
                    placeholder={activeMethodMeta.placeholderTid}
                    className="px-3 py-2 rounded border border-light-outline-variant text-sm font-mono focus:outline-none focus:border-light-primary"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-xs font-semibold">
                    Your Sender Phone / Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={senderAccount}
                    onChange={(e) => setSenderAccount(e.target.value)}
                    placeholder={activeMethodMeta.placeholderSender}
                    className="px-3 py-2 rounded border border-light-outline-variant text-sm focus:outline-none focus:border-light-primary"
                  />
                </div>
              </div>

              {selectedPlanModal === "organization" && (
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-semibold">
                    School or Organization Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="e.g. City Grammar School"
                    className="px-3 py-2 rounded border border-light-outline-variant text-sm focus:outline-none focus:border-light-primary"
                  />
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label className="text-xs font-semibold">
                  Payment Screenshot{" "}
                  <span className="font-normal text-light-outline">
                    (optional — speeds up verification)
                  </span>
                </label>
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-light-outline-variant bg-light-surface-container-low hover:bg-light-surface-container text-xs font-semibold cursor-pointer">
                    <ImagePlus className="w-4 h-4 text-light-primary" />
                    <span>
                      {receiptDataUrl ? "Receipt Attached ✓" : "Attach Receipt Screenshot"}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleReceiptFile}
                      className="hidden"
                    />
                  </label>
                  {receiptDataUrl && (
                    <button
                      type="button"
                      onClick={() => setReceiptDataUrl("")}
                      className="text-xs text-light-error hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>

              {/* Auto-Renewal Preference */}
              <label className="flex items-start gap-2.5 p-3 rounded border border-light-outline-variant bg-light-surface-container-low cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoRenewAtCheckout}
                  onChange={(e) => setAutoRenewAtCheckout(e.target.checked)}
                  className="mt-0.5"
                />
                <div className="flex flex-col">
                  <span className="text-xs font-bold text-light-on-surface">
                    Enable Auto-Renewal
                  </span>
                  <span className="text-[11px] text-light-on-surface-variant">
                    Automatically prepare your renewal each billing cycle so scanning never
                    pauses. You can turn off auto-renewal or cancel in 1 click anytime.
                  </span>
                </div>
              </label>

              <div className="flex flex-col gap-1">
                <label className="text-xs font-semibold">
                  Note <span className="font-normal text-light-outline">(optional)</span>
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional note for your subscription..."
                  className="px-3 py-2 rounded border border-light-outline-variant text-sm focus:outline-none focus:border-light-primary"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-light-outline-variant">
                <button
                  type="button"
                  onClick={() => setSelectedPlanModal(null)}
                  className="px-4 py-2 rounded border border-light-outline-variant text-xs font-semibold"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2.5 rounded bg-light-emerald text-white hover:opacity-95 text-xs font-semibold shadow-sm disabled:opacity-60"
                >
                  {submitting
                    ? "Submitting Payment..."
                    : `Confirm ${activeMethodMeta.label} Payment`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel Subscription Modal */}
      {cancelModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-4">
          <div
            ref={cancelModalRef}
            className="bg-white rounded-lg border border-light-outline-variant shadow-2xl max-w-md w-full p-6 flex flex-col gap-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="font-headline text-base font-bold text-light-on-surface">
                    Cancel Your Subscription
                  </h3>
                  <p className="text-xs text-light-on-surface-variant">
                    Choose how you would like to cancel <strong>{quota?.planLabel}</strong>.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCancelModalOpen(false)}
                className="p-1 rounded hover:bg-light-surface-container-low"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                disabled={lifecycleBusy}
                onClick={() => handleConfirmCancel(false)}
                className="w-full p-3.5 rounded-md border-2 border-light-primary bg-light-secondary-container/30 hover:bg-light-secondary-container/50 text-left flex flex-col gap-1 transition-colors"
              >
                <span className="text-xs font-bold text-light-primary">
                  Cancel at End of Billing Period (Recommended)
                </span>
                <span className="text-[11px] text-light-on-surface-variant">
                  Turns off auto-renewal immediately. You keep your full monthly page
                  allowance until{" "}
                  <strong>{formattedRenewsAt || "the end of your paid cycle"}</strong>, then
                  return to Free Starter (10 pages/day).
                </span>
              </button>

              <button
                type="button"
                disabled={lifecycleBusy}
                onClick={() => handleConfirmCancel(true)}
                className="w-full p-3.5 rounded-md border border-red-200 hover:bg-red-50 text-left flex flex-col gap-1 transition-colors"
              >
                <span className="text-xs font-bold text-light-error">
                  Cancel Immediately &amp; Switch to Free Starter
                </span>
                <span className="text-[11px] text-light-on-surface-variant">
                  Ends your paid plan right now and switches your account to the Free Starter
                  plan (10 free page scans per day).
                </span>
              </button>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setCancelModalOpen(false)}
                className="px-4 py-2 rounded border border-light-outline-variant text-xs font-semibold"
              >
                Keep My Subscription
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
