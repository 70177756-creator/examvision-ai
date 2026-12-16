"use client";

import React, { useEffect } from "react";
import HomePage from "@/app/page";
import { useExamVision } from "@/context/ExamVisionContext";

export default function AdminRoutePage() {
  const { setActiveSection } = useExamVision();

  useEffect(() => {
    setActiveSection("owner-admin");
  }, [setActiveSection]);

  return <HomePage />;
}
