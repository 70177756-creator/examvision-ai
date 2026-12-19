"use client";

import React, { useEffect, useRef } from "react";
import { AppShell } from "@/components/AppShell";
import { DashboardView } from "@/components/DashboardView";
import { ExamManagerView } from "@/components/ExamManagerView";
import { LiveScannerView } from "@/components/LiveScannerView";
import { ReviewQueueView } from "@/components/ReviewQueueView";
import { AnalyticsExportView } from "@/components/AnalyticsExportView";
import { SettingsView } from "@/components/SettingsView";
import { HelpView } from "@/components/HelpView";
import { OwnerAdminView } from "@/components/OwnerAdminView";
import { useExamVision } from "@/context/ExamVisionContext";
import { isReducedMotionPreferred, VINTRA_EASE } from "@/lib/motion";

export default function HomePage() {
  const { activeSection } = useExamVision();
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof el.animate !== "function" || isReducedMotionPreferred()) return;
    const anim = el.animate(
      [
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      {
        duration: 240,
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
        {(activeSection === "settings" || activeSection === "pricing") && <SettingsView />}
        {activeSection === "help" && <HelpView />}
        {activeSection === "owner-admin" && <OwnerAdminView />}
      </div>
    </AppShell>
  );
}
