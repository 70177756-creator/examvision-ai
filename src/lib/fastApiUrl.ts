export function resolveFastApiUrl(): string {
  const raw =
    process.env.FASTAPI_URL ||
    process.env.NEXT_PUBLIC_FASTAPI_URL ||
    process.env.FAST_API_URL ||
    process.env.RENDER_FASTAPI_URL ||
    (process.env.VERCEL
      ? "https://examvision-ai.onrender.com"
      : "http://127.0.0.1:8000");

  return raw.trim().replace(/^["']|["']$/g, "").replace(/\/+$/, "");
}
