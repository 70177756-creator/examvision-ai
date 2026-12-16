import { NextResponse } from "next/server";
import { resolveFastApiUrl } from "@/lib/fastApiUrl";

export const maxDuration = 60;

/** Called silently after sign-in so the grading service is ready by the time the teacher scans. */
export async function GET() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 50000);
    const res = await fetch(`${resolveFastApiUrl()}/health`, {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    return NextResponse.json({ ready: res.ok });
  } catch {
    return NextResponse.json({ ready: false });
  }
}
