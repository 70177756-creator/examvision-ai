"use client";

import React, { useEffect } from "react";
import { AppShell } from "@/components/AppShell";
import { OwnerAdminView } from "@/components/OwnerAdminView";
import { useExamVision } from "@/context/ExamVisionContext";

export default function AdminRoutePage() {
  const { setActiveSection } = useExamVision();

  useEffect(() => {
    setActiveSection("owner-admin");
  }, [setActiveSection]);

  return (
    <AppShell>
      <OwnerAdminView />
    </AppShell>
  );
}
