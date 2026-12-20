"use client";

import { ThemeControl } from "@/components/ui/ThemeControl";

import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Eye,
  EyeOff,
  FilePlus2,
  Flag,
  Loader2,
  Mail,
  ScanLine,
  ShieldCheck,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: Record<string, unknown>
          ) => void;
          prompt: () => void;
        };
      };
    };
  }
}

const FEATURES = [
  {
    icon: FilePlus2,
    title: "Create exams in minutes",
    text: "Add MCQs, fill-in-the-blanks, short answers and math questions with your own marking points.",
  },
  {
    icon: ScanLine,
    title: "Scan papers with your phone",
    text: "Hold each page under the camera — capture automatically, then review each page before OCR.",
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

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29a11.99 11.99 0 0 0 0 10.76l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function AuthScreen() {
  const { loginOrRegister } = useExamVision();

  const [tab, setTab] = useState<"login" | "register">("login");
  const [useEmailCodeLogin, setUseEmailCodeLogin] = useState(false);
  const [googleSheetOpen, setGoogleSheetOpen] = useState(false);
  const [otpStepActive, setOtpStepActive] = useState(false);

  const [googleNativeOAuth, setGoogleNativeOAuth] = useState(false);
  const [googleClientId, setGoogleClientId] = useState("");
  const gisContainerRef = useRef<HTMLDivElement | null>(null);

  const [name, setName] = useState("");
  const [department, setDepartment] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [socialBusy, setSocialBusy] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    fetch("/api/auth", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.socialProviders?.googleNativeOAuth) {
          setGoogleNativeOAuth(true);
        }
        if (d?.googleClientId) {
          setGoogleClientId(String(d.googleClientId));
        }
      })
      .catch(() => undefined);
  }, []);

  // Load Google Identity Services SDK automatically if googleClientId is configured
  useEffect(() => {
    if (!googleClientId || typeof window === "undefined") return;
    const initGis = () => {
      if (!window.google?.accounts?.id || !gisContainerRef.current) return;
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (resp) => {
          if (!resp.credential) return;
          setSocialBusy(true);
          setError(null);
          const r = await loginOrRegister({
            action: "google_id_token",
            credential: resp.credential,
          });
          setSocialBusy(false);
          if (!r.ok) setError(r.error || "Google sign-in failed.");
        },
      });
      gisContainerRef.current.innerHTML = "";
      window.google.accounts.id.renderButton(gisContainerRef.current, {
        theme: "outline",
        size: "large",
        text: "continue_with",
        shape: "rectangular",
        width: 380,
      });
    };

    if (window.google?.accounts?.id) {
      initGis();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = initGis;
    document.head.appendChild(script);
  }, [googleClientId, loginOrRegister]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const notice = params.get("oauth_notice");
    if (notice) {
      // Instead of breaking, open the seamless Google Inbox verification sheet!
      setGoogleSheetOpen(true);
      params.delete("oauth_notice");
      const clean =
        window.location.pathname + (params.toString() ? `?${params.toString()}` : "");
      window.history.replaceState({}, "", clean);
    }
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(() => {
      setResendCooldown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

  const switchTab = (next: "login" | "register") => {
    setTab(next);
    setGoogleSheetOpen(false);
    setUseEmailCodeLogin(false);
    setOtpStepActive(false);
    setOtpCode("");
    setError(null);
    setSuccessMsg(null);
    setPassword("");
    setConfirm("");
  };

  const handleContinueWithGoogle = () => {
    setError(null);
    setSuccessMsg(null);

    // 1. Native Google OAuth redirect when active on this domain
    if (googleNativeOAuth) {
      setSocialBusy(true);
      window.location.href = "/api/auth/oauth?provider=google";
      return;
    }

    // 2. Seamless Google Inbox Verification flow (never breaks on any custom domain or mobile browser!)
    setGoogleSheetOpen(true);
    setOtpStepActive(false);
    setOtpCode("");
  };

  const requestVerificationCode = async (
    purpose: "register" | "login_otp" | "google_continue"
  ) => {
    setError(null);
    setSuccessMsg(null);

    if (purpose === "register") {
      if (name.trim().length < 2) {
        setError("Please enter your full name.");
        return;
      }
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
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send_verification_code",
          purpose,
          email,
          name: purpose === "register" || purpose === "google_continue" ? name : undefined,
          password: purpose === "register" ? password : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.cooldownSeconds) setResendCooldown(Number(data.cooldownSeconds));
        setError(data.error || "Could not send verification code.");
        return;
      }
      setEmail(data.email || email.trim().toLowerCase());
      setOtpStepActive(true);
      setOtpCode("");
      setResendCooldown(30);
      setSuccessMsg(
        data.message || `A 6-digit verification code has been sent to ${email}.`
      );
    } catch {
      setError("Network error. Please check your internet connection.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Mode 0: Continue with Google seamless Gmail / Google Workspace verification
    if (googleSheetOpen) {
      if (!otpStepActive) {
        await requestVerificationCode("google_continue");
        return;
      }
      setBusy(true);
      const res = await loginOrRegister({
        action: "google_email_verify",
        email,
        name,
        otp: otpCode,
      });
      setBusy(false);
      if (!res.ok) setError(res.error || "Invalid verification code.");
      return;
    }

    // Mode 1: Sign In tab
    if (tab === "login") {
      if (useEmailCodeLogin) {
        if (!otpStepActive) {
          await requestVerificationCode("login_otp");
          return;
        }
        setBusy(true);
        const res = await loginOrRegister({
          action: "login_otp",
          email,
          otp: otpCode,
        });
        setBusy(false);
        if (!res.ok) setError(res.error || "Invalid verification code.");
        return;
      }

      setBusy(true);
      const res = await loginOrRegister({ action: "login", email, password });
      setBusy(false);
      if (!res.ok) setError(res.error || "Incorrect email or password.");
      return;
    }

    // Mode 2: Sign Up tab -> Step 1 sends 6-digit code; Step 2 verifies & transitions to Sign In
    if (!otpStepActive) {
      await requestVerificationCode("register");
      return;
    }

    setBusy(true);
    const res = await loginOrRegister({
      action: "register",
      email,
      password,
      name,
      department,
      otp: otpCode,
    });
    setBusy(false);

    if (!res.ok) {
      setError(res.error || "Invalid verification code.");
      return;
    }

    if (res.verifiedAndRegistered) {
      const verifiedEmail = res.email || email;
      setTab("login");
      setUseEmailCodeLogin(false);
      setOtpStepActive(false);
      setOtpCode("");
      setEmail(verifiedEmail);
      setPassword("");
      setConfirm("");
      setError(null);
      setSuccessMsg(
        res.message ||
          "Email verified! Your account is ready — enter your password below to sign in."
      );
    }
  };

  const inputCls =
    "w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-white text-sm focus:outline-none focus:border-light-primary focus:ring-2 focus:ring-light-primary/15";

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-light-surface">
      <div className="absolute right-4 top-4 z-10"><ThemeControl /></div>
      {/* Left Brand Panel */}
      <aside className="hidden lg:flex flex-col justify-between bg-sidebar text-on-sidebar p-12">
        <div className="flex items-center gap-3">
          <img
            src="/logo-256.png?v=3"
            alt="ExamVision AI"
            className="w-12 h-12 object-contain shrink-0"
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

      {/* Right Auth Panel */}
      <main className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md flex flex-col gap-5">
          <div className="flex lg:hidden items-center gap-3">
            <img
              src="/logo-256.png?v=3"
              alt="ExamVision AI"
              className="w-11 h-11 object-contain shrink-0"
            />
            <p className="text-lg font-semibold">ExamVision AI</p>
          </div>

          <div className="flex flex-col gap-1">
            <h1 className="font-headline text-2xl font-bold text-light-on-surface">
              {otpStepActive
                ? "Verify your email address"
                : googleSheetOpen
                ? "Continue with Google"
                : tab === "register"
                ? "Create your account"
                : "Sign in to ExamVision AI"}
            </h1>
            <p className="text-sm text-light-on-surface-variant">
              {otpStepActive
                ? `Enter the 6-digit verification code sent to ${email}.`
                : googleSheetOpen
                ? "Enter your Google / Gmail address — we'll send an instant 6-digit Google inbox code to sign you right in."
                : tab === "register"
                ? "Enter your real email address — we'll send a 6-digit verification code before activating your login."
                : "Continue with Google or sign in with your verified email address."}
            </p>
          </div>

          {/* Unbreakable Continue with Google Button + Sign In / Sign Up Switcher */}
          {!otpStepActive && !googleSheetOpen && (
            <>
              {googleClientId ? (
                <div className="w-full flex justify-center">
                  <div ref={gisContainerRef} className="w-full flex justify-center" />
                </div>
              ) : (
                <button
                  type="button"
                  disabled={socialBusy || busy}
                  onClick={handleContinueWithGoogle}
                  className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded border border-light-outline-variant bg-white hover:bg-light-surface-container-low text-sm font-semibold text-light-on-surface shadow-xs transition-colors disabled:opacity-60"
                >
                  {socialBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin text-light-primary" />
                  ) : (
                    <GoogleIcon />
                  )}
                  <span>Continue with Google</span>
                </button>
              )}

              <div className="relative flex items-center py-0.5">
                <div className="grow border-t border-light-outline-variant" />
                <span className="shrink mx-3 text-[11px] font-semibold uppercase tracking-wider text-light-outline">
                  or continue with email
                </span>
                <div className="grow border-t border-light-outline-variant" />
              </div>

              <div className="grid grid-cols-2 gap-1 bg-light-surface-container p-1 rounded">
                <button
                  type="button"
                  onClick={() => switchTab("login")}
                  className={`py-2 rounded text-sm font-semibold transition-colors ${
                    tab === "login"
                      ? "bg-white shadow-xs text-light-primary"
                      : "text-light-on-surface-variant hover:text-light-on-surface"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => switchTab("register")}
                  className={`py-2 rounded text-sm font-semibold transition-colors ${
                    tab === "register"
                      ? "bg-white shadow-xs text-light-primary"
                      : "text-light-on-surface-variant hover:text-light-on-surface"
                  }`}
                >
                  Sign Up (New User)
                </button>
              </div>
            </>
          )}

          {successMsg && (
            <div className="flex items-start gap-2.5 text-xs text-emerald-900 bg-emerald-50 border border-emerald-300 px-3.5 py-2.5 rounded leading-relaxed">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
            {otpStepActive ? (
              <>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="otp" className="text-xs font-semibold">
                    6-Digit Verification Code
                  </label>
                  <input
                    id="otp"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    autoFocus
                    value={otpCode}
                    onChange={(e) =>
                      setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    placeholder="000000"
                    className="w-full px-4 py-3 rounded border border-light-outline-variant bg-white text-center font-mono text-2xl font-bold tracking-[0.45em] focus:outline-none focus:border-light-primary focus:ring-2 focus:ring-light-primary/15"
                  />
                  <span className="text-[11px] text-light-on-surface-variant">
                    Open your inbox (if Gmail grouped multiple emails, check the latest one at
                    the bottom) and enter the 6-digit code.
                  </span>
                </div>

                {error && (
                  <p
                    role="alert"
                    className="text-xs text-light-error bg-red-50 border border-red-200 px-3 py-2 rounded leading-relaxed"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy || otpCode.length !== 6}
                  className="w-full inline-flex items-center justify-center gap-2 py-3 rounded bg-light-primary text-white hover:bg-light-primary-container font-semibold text-sm shadow-sm disabled:opacity-60"
                >
                  {busy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  <span>
                    {busy
                      ? "Verifying code..."
                      : googleSheetOpen
                      ? "Verify Google Account & Continue"
                      : tab === "register"
                      ? "Verify Email & Activate Account"
                      : "Verify Code & Sign In"}
                  </span>
                </button>

                <div className="flex items-center justify-between pt-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setOtpStepActive(false);
                      setOtpCode("");
                      setError(null);
                      setSuccessMsg(null);
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-light-on-surface-variant hover:text-light-on-surface"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Change email</span>
                  </button>

                  <button
                    type="button"
                    disabled={busy || resendCooldown > 0}
                    onClick={() =>
                      requestVerificationCode(
                        googleSheetOpen
                          ? "google_continue"
                          : tab === "register"
                          ? "register"
                          : "login_otp"
                      )
                    }
                    className="font-semibold text-light-primary hover:underline disabled:text-light-outline disabled:no-underline"
                  >
                    {resendCooldown > 0
                      ? `Resend code in ${resendCooldown}s`
                      : "Resend verification code"}
                  </button>
                </div>
              </>
            ) : googleSheetOpen ? (
              <>
                <div className="p-3 rounded bg-light-surface-container-low border border-light-outline-variant flex items-center gap-2.5 text-xs font-semibold text-light-on-surface">
                  <GoogleIcon />
                  <span>Instant Google / Gmail Verification</span>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="g-email" className="text-xs font-semibold">
                    Google / Gmail Address
                  </label>
                  <input
                    id="g-email"
                    type="email"
                    required
                    autoFocus
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="yourname@gmail.com"
                    className={inputCls}
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="g-name" className="text-xs font-semibold">
                    Your Name{" "}
                    <span className="font-normal text-light-outline">
                      (for new Google accounts)
                    </span>
                  </label>
                  <input
                    id="g-name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. "
                    className={inputCls}
                  />
                </div>

                {error && (
                  <p
                    role="alert"
                    className="text-xs text-light-error bg-red-50 border border-red-200 px-3 py-2 rounded leading-relaxed"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-2 py-3 rounded bg-light-primary text-white hover:bg-light-primary-container font-semibold text-sm shadow-sm disabled:opacity-60"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleIcon />}
                  <span>
                    {busy ? "Sending Google verification code..." : "Continue with Google"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setGoogleSheetOpen(false);
                    setError(null);
                  }}
                  className="inline-flex items-center justify-center gap-1 text-xs font-semibold text-light-on-surface-variant hover:text-light-on-surface pt-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to password sign-in</span>
                </button>
              </>
            ) : (
              <>
                {tab === "register" && (
                  <>
                    <div className="flex flex-col gap-1">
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
                    <div className="flex flex-col gap-1">
                      <label htmlFor="school" className="text-xs font-semibold">
                        School / Institution{" "}
                        <span className="font-normal text-light-outline">(optional)</span>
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

                <div className="flex flex-col gap-1">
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
                    placeholder="you@gmail.com or you@school.edu"
                    className={inputCls}
                  />
                </div>

                {!(tab === "login" && useEmailCodeLogin) && (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <label htmlFor="password" className="text-xs font-semibold">
                        Password
                      </label>
                      {tab === "login" && (
                        <button
                          type="button"
                          onClick={() => {
                            setUseEmailCodeLogin(true);
                            setError(null);
                            setSuccessMsg(null);
                          }}
                          className="text-[11px] font-semibold text-light-primary hover:underline"
                        >
                          Sign in with email code instead
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="password"
                        type={showPassword ? "text" : "password"}
                        required
                        autoComplete={
                          tab === "login" ? "current-password" : "new-password"
                        }
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          tab === "register"
                            ? "Create a password (8+ characters)"
                            : "Your password"
                        }
                        className={`${inputCls} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-light-outline hover:text-light-on-surface"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {tab === "login" && useEmailCodeLogin && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-light-on-surface-variant">
                      We&apos;ll send a 6-digit login code to your verified email.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setUseEmailCodeLogin(false);
                        setError(null);
                      }}
                      className="font-semibold text-light-primary hover:underline shrink-0 ml-2"
                    >
                      Use password
                    </button>
                  </div>
                )}

                {tab === "register" && (
                  <div className="flex flex-col gap-1">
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
                  <p
                    role="alert"
                    className="text-xs text-light-error bg-red-50 border border-red-200 px-3 py-2 rounded leading-relaxed"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy || socialBusy}
                  className="w-full inline-flex items-center justify-center gap-2 py-3 rounded bg-light-primary text-white hover:bg-light-primary-container font-semibold text-sm shadow-sm disabled:opacity-60"
                >
                  {busy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : tab === "register" || useEmailCodeLogin ? (
                    <Mail className="w-4 h-4" />
                  ) : null}
                  <span>
                    {busy
                      ? tab === "login" && !useEmailCodeLogin
                        ? "Signing in..."
                        : "Checking email & sending code..."
                      : tab === "register"
                      ? "Send Verification Code"
                      : useEmailCodeLogin
                      ? "Send 6-Digit Login Code"
                      : "Sign In"}
                  </span>
                </button>
              </>
            )}
          </form>

          {!otpStepActive && !googleSheetOpen && (
            <p className="text-xs text-center text-light-on-surface-variant">
              {tab === "register"
                ? "Already verified your email? "
                : "First time using ExamVision AI? "}
              <button
                type="button"
                onClick={() => switchTab(tab === "register" ? "login" : "register")}
                className="font-semibold text-light-primary hover:underline"
              >
                {tab === "register" ? "Sign in here" : "Sign up & verify your email"}
              </button>
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
