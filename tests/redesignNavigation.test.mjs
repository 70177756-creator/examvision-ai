import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("Main sidebar navigation exposes exact 7 modern teacher items without legacy billing or training", () => {
  const appShell = readFileSync("src/components/AppShell.tsx", "utf8");
  for (const label of [
    "Overview",
    "Exams",
    "Scan & Grade",
    "Review Queue",
    "Results & Reports",
    "Settings",
    "Help",
  ]) {
    assert.ok(appShell.includes(`"${label}"`), `Missing nav label: ${label}`);
  }
  assert.ok(appShell.includes("Administration"), "Restricted Administration link missing");
  for (const forbidden of [
    "Plans & Quota",
    "Owner Console",
    "NayaPay",
    "JazzCash",
    "EasyPaisa",
    "Receiving Wallets",
    "Training Samples",
  ]) {
    assert.ok(!appShell.includes(forbidden), `Forbidden legacy text in AppShell: ${forbidden}`);
  }
});

test("Overview dashboard includes all 5 primary teacher actions and real metrics", () => {
  const dashboard = readFileSync("src/components/DashboardView.tsx", "utf8");
  for (const action of [
    "Create Exam",
    "Upload Question Paper",
    "Add Teacher Solution",
    "Scan Answer Papers",
    "Review Results",
  ]) {
    assert.ok(dashboard.includes(action), `Missing Overview action: ${action}`);
  }
  for (const metric of [
    "Total Exams",
    "Papers Graded",
    "Pending Review",
    "Grading Progress",
  ]) {
    assert.ok(dashboard.includes(metric), `Missing Overview metric: ${metric}`);
  }
});

test("Restricted Administration console organizes into 4 clean sections without legacy wallets or raw DB editor", () => {
  const admin = readFileSync("src/components/OwnerAdminView.tsx", "utf8");
  for (const tab of [
    "System Overview",
    "User Management",
    "Service Health",
    "Application Settings",
  ]) {
    assert.ok(admin.includes(tab), `Missing Administration section: ${tab}`);
  }
  assert.ok(admin.includes("maskEmail"), "Admin user table must mask email identifiers");
  for (const forbidden of [
    "NayaPay",
    "JazzCash",
    "EasyPaisa",
    "ReceivingWallet",
    "Wallet & Card Payments",
    "Training Samples",
    "subscriptionRequests",
  ]) {
    assert.ok(!admin.includes(forbidden), `Forbidden legacy admin artifact: ${forbidden}`);
  }
});

test("Dedicated Settings and Help views exist and omit legacy payment/training controls", () => {
  const settings = readFileSync("src/components/SettingsView.tsx", "utf8");
  const help = readFileSync("src/components/HelpView.tsx", "utf8");
  assert.ok(settings.includes("Educator Profile"));
  assert.ok(settings.includes("AI Grading & Data Privacy"));
  assert.ok(help.includes("End-to-End Grading Workflow"));
  assert.ok(help.includes("Camera & Scanning Best Practices"));
  assert.ok(!settings.includes("NayaPay"));
  assert.ok(!help.includes("NayaPay"));
});
