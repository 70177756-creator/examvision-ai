"use client";

import React, { useEffect, useRef } from "react";

export type BadgeTone = "indigo" | "blue" | "emerald" | "amber" | "rose" | "slate";

const BADGE_STYLES: Record<BadgeTone, string> = {
  indigo: "bg-indigo-50 text-indigo-700 border-indigo-200/80",
  blue: "bg-blue-50 text-blue-700 border-blue-200/80",
  emerald: "bg-emerald-50 text-emerald-700 border-emerald-200/80",
  amber: "bg-amber-50 text-amber-800 border-amber-200/80",
  rose: "bg-rose-50 text-rose-700 border-rose-200/80",
  slate: "bg-slate-100 text-slate-700 border-slate-200",
};

export function StatusBadge({
  tone = "slate",
  children,
  className = "",
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${BADGE_STYLES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-1">
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-indigo-600 mb-1">
            {eyebrow}
          </p>
        )}
        <h2 className="font-headline text-2xl sm:text-[26px] font-bold tracking-tight text-slate-900">
          {title}
        </h2>
        {description && (
          <p className="mt-1 text-sm text-slate-600 max-w-2xl leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>
      )}
    </div>
  );
}

export function SectionCard({
  title,
  description,
  headerRight,
  children,
  className = "",
  bodyClassName = "",
}: {
  title?: string;
  description?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      className={`bg-white border border-slate-200/90 rounded-lg shadow-saas-card overflow-hidden ${className}`}
    >
      {(title || headerRight) && (
        <header className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            {title && (
              <h3 className="font-headline text-[15px] font-semibold text-slate-900">
                {title}
              </h3>
            )}
            {description && (
              <p className="text-xs text-slate-500 mt-0.5">{description}</p>
            )}
          </div>
          {headerRight && <div className="shrink-0">{headerRight}</div>}
        </header>
      )}
      <div className={bodyClassName || "p-5"}>{children}</div>
    </section>
  );
}

export function StatCard({
  label,
  value,
  subtext,
  icon: Icon,
  tone = "blue",
  badge,
  footer,
}: {
  label: string;
  value: React.ReactNode;
  subtext?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: "blue" | "indigo" | "emerald" | "amber";
  badge?: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const iconColors = {
    blue: "bg-blue-50 text-blue-600 ring-1 ring-blue-100",
    indigo: "bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100",
    emerald: "bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100",
    amber: "bg-amber-50 text-amber-600 ring-1 ring-amber-100",
  }[tone];

  return (
    <article className="ev-card rounded-lg p-5 flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-3">
        <span className="text-xs font-semibold text-slate-500 tracking-wide">
          {label}
        </span>
        <span className={`w-9 h-9 rounded-md flex items-center justify-center shrink-0 ${iconColors}`}>
          <Icon className="w-[18px] h-[18px]" />
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-headline text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
          {value}
        </p>
        {badge}
      </div>
      {subtext && <p className="text-xs text-slate-500">{subtext}</p>}
      {footer}
    </article>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  actions,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6">
      <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100 flex items-center justify-center mb-4">
        <Icon className="w-6 h-6" />
      </div>
      <h4 className="font-headline text-base font-semibold text-slate-900">{title}</h4>
      <p className="text-sm text-slate-500 max-w-md mt-1.5 leading-relaxed">
        {description}
      </p>
      {actions && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {actions}
        </div>
      )}
    </div>
  );
}

export function Modal({
  label, onDismiss, className = "", children,
}: {
  label: string;
  onDismiss: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(event) => { event.preventDefault(); onDismiss(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onDismiss(); }}
      className={"m-auto max-h-[95dvh] w-[calc(100%-2rem)] max-w-xl overflow-auto rounded-lg bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/65 " + className}>
      {children}
    </dialog>
  );
}
