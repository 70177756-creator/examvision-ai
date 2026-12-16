"use client";

import React, { useState } from "react";
import {
  BarChart3,
  Eye,
  EyeOff,
  FilePlus2,
  Flag,
  Loader2,
  ScanLine,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";

const FEATURES = [
  {
    icon: FilePlus2,
    title: "Create exams in minutes",
    text: "Add MCQs, fill-in-the-blanks, short answers and math questions with your own marking points.",
  },
  {
    icon: ScanLine,
    title: "Scan papers with your phone",
    text: "Hold each page under the camera — it captures automatically and reads the student's answers.",
  },
  {
    icon: Flag,
    title: "Stay in control",
    text: "Anything the app isn't sure about is sent to you for a quick check before marks are final.",
  },
  {
    icon: BarChart3,
    title: "Instant results",
    text: "See class averages and difficult questions, and download PDF marksheets or Excel result sheets.",
  },
];

export function AuthScreen() {
  const { loginOrRegister } = useExamVision();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [department, setDepartment] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const switchMode = (next: "login" | "register") => {
    setMode(next);
    setError(null);
    setPassword("");
    setConfirm("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === "register") {
      if (password.length < 8) {
        setError("Password must be at least 8 characters long.");
        return;
      }
      if (password !== confirm) {
        setError("Passwords do not match.");
        return;
      }
    }
    setBusy(true);
    const res = await loginOrRegister({
      action: mode,
      email,
      password,
      name: mode === "register" ? name : undefined,
      department: mode === "register" ? department : undefined,
    });
    setBusy(false);
    if (!res.ok) setError(res.error || "Something went wrong. Please try again.");
  };

  const inputCls =
    "w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-white text-sm focus:outline-none focus:border-light-primary focus:ring-2 focus:ring-light-primary/15";

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-light-surface">
      {/* Brand panel */}
      <aside className="hidden lg:flex flex-col justify-between bg-sidebar text-on-sidebar p-12">
        <div className="flex items-center gap-3">
          <img
            src="/logo-256.png"
            alt="ExamVision AI"
            className="w-12 h-12 rounded-md object-contain bg-white/95 p-0.5"
          />
          <div>
            <p className="text-lg font-semibold leading-tight">ExamVision AI</p>
            <p className="text-[11px] font-semibold tracking-wide uppercase text-sidebar-muted">
              Smart Exam Grading
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-8 max-w-md">
          <div className="flex flex-col gap-3">
            <h2 className="font-headline text-3xl font-bold leading-tight">
              Spend less time checking papers, more time teaching.
            </h2>
            <p className="text-sm text-sidebar-muted">
              Scan handwritten answer sheets, get marks in seconds, and review only what needs
              your attention.
            </p>
          </div>
          <ul className="flex flex-col gap-5">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <li key={f.title} className="flex gap-3.5">
                  <span className="w-9 h-9 shrink-0 rounded-md bg-light-primary-container/20 text-sky-300 flex items-center justify-center">
                    <Icon className="w-[18px] h-[18px]" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold">{f.title}</p>
                    <p className="text-xs text-sidebar-muted leading-relaxed">{f.text}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <p className="text-xs text-sidebar-muted">
          © {new Date().getFullYear()} ExamVision AI
        </p>
      </aside>

      {/* Form panel */}
      <main className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md flex flex-col gap-6">
          <div className="flex lg:hidden items-center gap-3">
            <img src="/logo-256.png" alt="ExamVision AI" className="w-11 h-11 object-contain" />
            <p className="text-lg font-semibold">ExamVision AI</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <h1 className="font-headline text-2xl font-bold text-light-on-surface">
              {mode === "login" ? "Sign in to your account" : "Create your teacher account"}
            </h1>
            <p className="text-sm text-light-on-surface-variant">
              {mode === "login"
                ? "Welcome back! Enter your details to continue."
                : "It's free and takes less than a minute."}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1 bg-light-surface-container p-1 rounded">
            {(["login", "register"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => switchMode(m)}
                className={`py-2 rounded text-sm font-semibold transition-colors ${
                  mode === m
                    ? "bg-white shadow-sm text-light-primary"
                    : "text-light-on-surface-variant hover:text-light-on-surface"
                }`}
              >
                {m === "login" ? "Sign In" : "Create Account"}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {mode === "register" && (
              <>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="name" className="text-xs font-semibold">
                    Full name
                  </label>
                  <input
                    id="name"
                    type="text"
                    required
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Ayesha Khan"
                    className={inputCls}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="school" className="text-xs font-semibold">
                    School / Institution <span className="font-normal text-light-outline">(optional)</span>
                  </label>
                  <input
                    id="school"
                    type="text"
                    autoComplete="organization"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="e.g. City Public School"
                    className={inputCls}
                  />
                </div>
              </>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="email" className="text-xs font-semibold">
                Email address
              </label>
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@school.edu"
                className={inputCls}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="password" className="text-xs font-semibold">
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "register" ? "At least 8 characters" : "Your password"}
                  className={`${inputCls} pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-light-outline hover:text-light-on-surface"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mode === "register" && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="confirm" className="text-xs font-semibold">
                  Confirm password
                </label>
                <input
                  id="confirm"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Re-enter your password"
                  className={inputCls}
                />
              </div>
            )}

            {error && (
              <p role="alert" className="text-sm text-light-error bg-red-50 border border-red-200 px-3 py-2 rounded">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 py-3 rounded bg-light-primary text-white hover:bg-light-primary-container font-semibold text-sm shadow-sm disabled:opacity-60"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              {busy
                ? mode === "login"
                  ? "Signing in..."
                  : "Creating account..."
                : mode === "login"
                ? "Sign In"
                : "Create Account"}
            </button>
          </form>

          <p className="text-sm text-center text-light-on-surface-variant">
            {mode === "login" ? "New to ExamVision AI? " : "Already have an account? "}
            <button
              type="button"
              onClick={() => switchMode(mode === "login" ? "register" : "login")}
              className="font-semibold text-light-primary hover:underline"
            >
              {mode === "login" ? "Create an account" : "Sign in"}
            </button>
          </p>
        </div>
      </main>
    </div>
  );
}
