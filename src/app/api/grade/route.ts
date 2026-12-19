import { NextResponse } from "next/server";
import { getCurrentSessionUser } from "@/lib/auth";
import { guarded, limit, RequestError } from "@/lib/security";
import { gradeRequest, listRuns } from "@/lib/gradingRuns";

export const maxDuration = 60;

export const GET = guarded(async () => {
  const user = await getCurrentSessionUser();
  if (!user) throw new RequestError(401);
  return NextResponse.json({ runs: await listRuns(user.id) });
});

export const POST = guarded(async (req) => {
  const deadline = Date.now() + 45000;
  const user = await getCurrentSessionUser();
  if (!user) throw new RequestError(401);
  await limit("GRADE", user.id);
  const result = await gradeRequest(user.id, await req.json(), deadline);
  return NextResponse.json(result, { status: result.isComplete ? 200 : 202 });
});
