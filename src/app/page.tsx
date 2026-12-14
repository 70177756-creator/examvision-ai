"use client";

import React from "react";
import { AppShell } from "@/components/AppShell";
import { DashboardView } from "@/components/DashboardView";
import { ExamManagerView } from "@/components/ExamManagerView";
import { LiveScannerView } from "@/components/LiveScannerView";
import { ReviewQueueView } from "@/components/ReviewQueueView";
import { AnalyticsExportView } from "@/components/AnalyticsExportView";
import { useExamVision } from "@/context/ExamVisionContext";

export default function HomePage() {
  const { activeSection } = useExamVision();

  return (
    <AppShell>
      {activeSection === "dashboard" && <DashboardView />}
      {activeSection === "create-exam" && <ExamManagerView />}
      {activeSection === "live-scanner" && <LiveScannerView />}
      {activeSection === "grading-review" && <ReviewQueueView />}
      {activeSection === "analytics" && <AnalyticsExportView />}
    </AppShell>
  );
}
