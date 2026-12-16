"use client";

import React, { useEffect, useRef } from "react";
import { AppShell } from "@/components/AppShell";
import { DashboardView } from "@/components/DashboardView";
import { ExamManagerView } from "@/components/ExamManagerView";
import { LiveScannerView } from "@/components/LiveScannerView";
import { ReviewQueueView } from "@/components/ReviewQueueView";
import { AnalyticsExportView } from "@/components/AnalyticsExportView";
import { PricingPlansView } from "@/components/PricingPlansView";
import { OwnerAdminView } from "@/components/OwnerAdminView";
import { useExamVision } from "@/context/ExamVisionContext";
import { isReducedMotionPreferred, VINTRA_EASE } from "@/lib/motion";

export default function HomePage() {
  const { activeSection } = useExamVision();
  const stageRef = useRef<HTMLDivElement | null>(null);

  // Vintra-style WAAPI section cross-rise (`opacity 0->1, translateY(10px)->0, blur(5px)->0`)
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof el.animate !== "function" || isReducedMotionPreferred()) return;
    const anim = el.animate(
      [
        { opacity: 0, transform: "translateY(10px)", filter: "blur(5px)" },
        { opacity: 1, transform: "translateY(0)", filter: "blur(0px)" },
      ],
      {
        duration: 320,
        easing: VINTRA_EASE,
        fill: "both",
      }
    );
    return () => anim.cancel();
  }, [activeSection]);

  return (
    <AppShell>
      <div ref={stageRef} className="flex flex-col gap-6">
        {activeSection === "dashboard" && <DashboardView />}
        {activeSection === "create-exam" && <ExamManagerView />}
        {activeSection === "live-scanner" && <LiveScannerView />}
        {activeSection === "grading-review" && <ReviewQueueView />}
        {activeSection === "analytics" && <AnalyticsExportView />}
        {activeSection === "pricing" && <PricingPlansView />}
        {activeSection === "owner-admin" && <OwnerAdminView />}
      </div>
    </AppShell>
  );
}
