import { NextResponse } from "next/server";
import { getCurrentSessionUser } from "@/lib/auth";
import { guarded, limit, RequestError } from "@/lib/security";
import { readDrafts, changeDraft } from "@/lib/examDrafts";

export const maxDuration = 60;
export const GET = guarded(async (req) => {
  const user = await getCurrentSessionUser();
  if (!user) throw new RequestError(401);
  return NextResponse.json(
    await readDrafts(user.id, req.nextUrl.searchParams.get("id")),
  );
});
// Bound concurrent parsing, decoding and provider work in each function instance.
let active = 0;
export const POST = guarded(async (req) => {
  const deadline = Date.now() + 45000;
  const user = await getCurrentSessionUser();
  if (!user) throw new RequestError(401);
  await limit("UPLOAD", user.id);
  if (active >= 2) throw new RequestError(429, 3);
  active++;
  try {
    return NextResponse.json(await changeDraft(user, req, deadline));
  } finally {
    active--;
  }
});
