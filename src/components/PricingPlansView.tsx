"use client";

import React, { useRef, useState } from "react";
import {
  Building2,
  Check,
  Crown,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { SubscriptionPlanId } from "@/lib/appConfig";
import {
  useAnimatedNumber,
  useVintraModalEntrance,
  useVintraRiseIn,
} from "@/lib/motion";

export function PricingPlansView() {
  const { appConfig, quota, currentUser, requestPlanUpgrade } = useExamVision();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);

  const [selectedPlanModal, setSelectedPlanModal] = useState<SubscriptionPlanId | null>(
    null
  );
  const [orgName, setOrgName] = useState(currentUser?.department || "");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useVintraRiseIn(containerRef, []);
  useVintraModalEntrance(modalRef, Boolean(selectedPlanModal));

  const activePlan = quota?.plan || "free";
  const isOwner = currentUser?.role === "admin";
  const usedCount = useAnimatedNumber(quota?.used ?? 0, 700, 0);
  const usagePct =
    quota && quota.limit > 0 && !isOwner
      ? Math.min(100, Math.round((quota.used / quota.limit) * 100))
      : 0;

  const handleChoosePlan = (planId: SubscriptionPlanId) => {
    if (planId === "free") return;
    const checkoutUrl =
      planId === "pro_monthly"
        ? appConfig.checkoutUrls.pro_monthly
        : planId === "pro_yearly"
        ? appConfig.checkoutUrls.pro_yearly
        : appConfig.checkoutUrls.organization;

    if (checkoutUrl && checkoutUrl.startsWith("http")) {
      window.open(checkoutUrl, "_blank", "noopener,noreferrer");
      return;
    }
    setSelectedPlanModal(planId);
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlanModal) return;
    setSubmitting(true);
    const ok = await requestPlanUpgrade({
      requestedPlan: selectedPlanModal,
      organizationName: orgName,
      notes,
    });
    setSubmitting(false);
    if (ok) {
      setSelectedPlanModal(null);
      setNotes("");
    }
  };

  const { plans } = appConfig;

  return (
    <div ref={containerRef} className="flex flex-col gap-6">
      {/* Current Usage & Plan Summary Card */}
      <section
        data-vintra-rise
        className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-5"
      >
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-light-secondary-container text-light-primary text-xs font-bold">
              Current Plan: {quota?.planLabel || "Free Starter"}
            </span>
            {isOwner && (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
                Owner Unlimited
              </span>
            )}
          </div>
          <h2 className="font-headline text-xl font-bold text-light-on-surface">
            Simple, educator-friendly plans that scale with your classes
          </h2>
          <p className="text-sm text-light-on-surface-variant max-w-2xl">
            Every account includes{" "}
            <strong>{plans.free.dailyPageLimit} free page scans per day</strong>. Upgrade
            anytime for high-volume monthly, annual, or whole-school grading.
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
            <div className="flex items-baseline gap-1">
              <span className="font-headline text-4xl font-bold tabular-nums">
                ${plans.pro_monthly.priceUsd}
              </span>
              <span className="text-xs text-light-on-surface-variant">/ month</span>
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
            disabled={activePlan === "pro_monthly"}
            onClick={() => handleChoosePlan("pro_monthly")}
            className="w-full py-2.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-xs font-semibold shadow-sm transition-colors disabled:opacity-60"
          >
            {activePlan === "pro_monthly"
              ? "Active Subscription"
              : `Subscribe · $${plans.pro_monthly.priceUsd}/mo`}
          </button>
        </article>

        {/* 3. Educator Pro Annual ($79/yr — Best Value Highlighted) */}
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
                Just ${plans.pro_yearly.monthlyEquivalentUsd.toFixed(2)}/month billed yearly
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
            disabled={activePlan === "pro_yearly"}
            onClick={() => handleChoosePlan("pro_yearly")}
            className="w-full py-2.5 rounded bg-light-emerald text-white hover:opacity-95 text-xs font-semibold shadow-sm transition-opacity disabled:opacity-60"
          >
            {activePlan === "pro_yearly"
              ? "Active Subscription"
              : `Get Yearly · $${plans.pro_yearly.priceUsd}/yr`}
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
            <div className="flex flex-col">
              <div className="flex items-baseline gap-1">
                <span className="font-headline text-4xl font-bold text-white tabular-nums">
                  ${plans.organization.priceUsd}
                </span>
                <span className="text-xs text-sidebar-muted">/ month</span>
              </div>
              <span className="text-[11px] font-semibold text-sky-300">
                Or ${plans.organization.yearlyPriceUsd}/year for the whole school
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
            disabled={activePlan === "organization"}
            onClick={() => handleChoosePlan("organization")}
            className="w-full py-2.5 rounded bg-light-primary-container text-white hover:bg-blue-500 text-xs font-semibold shadow-sm transition-colors disabled:opacity-60"
          >
            {activePlan === "organization"
              ? "Active School Plan"
              : "Activate School Plan"}
          </button>
        </article>
      </section>

      {/* Blur-and-Scale Plan Upgrade Modal */}
      {selectedPlanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div
            ref={modalRef}
            className="bg-white rounded-lg border border-light-outline-variant shadow-2xl max-w-md w-full p-6 flex flex-col gap-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-light-primary">
                  Plan Upgrade
                </span>
                <h3 className="font-headline text-lg font-bold text-light-on-surface">
                  Activate{" "}
                  {selectedPlanModal === "pro_monthly"
                    ? `${plans.pro_monthly.name} ($${plans.pro_monthly.priceUsd}/mo)`
                    : selectedPlanModal === "pro_yearly"
                    ? `${plans.pro_yearly.name} ($${plans.pro_yearly.priceUsd}/yr)`
                    : `${plans.organization.name} ($${plans.organization.priceUsd}/mo)`}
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

            <form onSubmit={handleSubmitRequest} className="flex flex-col gap-3.5">
              <div className="flex flex-col gap-1">
                <label className="text-xs font-semibold">
                  School or Organization Name{" "}
                  {selectedPlanModal !== "organization" && (
                    <span className="font-normal text-light-outline">(optional)</span>
                  )}
                </label>
                <input
                  type="text"
                  required={selectedPlanModal === "organization"}
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="e.g. Beaconhouse / City Grammar School"
                  className="px-3 py-2 rounded border border-light-outline-variant text-sm focus:outline-none focus:border-light-primary"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-xs font-semibold">
                  Billing / Payment Note{" "}
                  <span className="font-normal text-light-outline">(optional)</span>
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Any billing preference, invoice email, or number of teachers..."
                  className="px-3 py-2 rounded border border-light-outline-variant text-sm focus:outline-none focus:border-light-primary"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedPlanModal(null)}
                  className="px-4 py-2 rounded border border-light-outline-variant text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded bg-light-primary text-white hover:bg-light-primary-container text-xs font-semibold shadow-sm disabled:opacity-60"
                >
                  {submitting ? "Submitting..." : "Confirm Upgrade Request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
