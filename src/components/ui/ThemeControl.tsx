"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

export function ThemeControl() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem("examvision-theme"); } catch {}
    const selected = saved === "dark" || (saved !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", selected);
    setDark(selected);
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const followSystem = (event: MediaQueryListEvent) => {
      try { if (localStorage.getItem("examvision-theme")) return; } catch {}
      document.documentElement.classList.toggle("dark", event.matches);
      setDark(event.matches);
    };
    scheme.addEventListener("change", followSystem);
    return () => scheme.removeEventListener("change", followSystem);
  }, []);
  const Icon = dark ? Sun : Moon;
  const label = dark ? "Use light theme" : "Use dark theme";
  return (
    <button type="button" className="ev-secondary p-2" aria-label={label} title={label}
      onClick={() => {
        document.documentElement.classList.toggle("dark", !dark);
        try { localStorage.setItem("examvision-theme", dark ? "light" : "dark"); } catch {}
        setDark(!dark);
      }}>
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
}
