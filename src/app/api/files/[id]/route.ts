import { getCurrentSessionUser } from "@/lib/auth";
import { readFile } from "@/lib/blobStorage";
import { guarded, RequestError } from "@/lib/security";

export const GET = guarded(async (_req, context: { params: Promise<{ id: string }> }) => {
  const user = await getCurrentSessionUser();
  if (!user) throw new RequestError(401);
  return readFile((await context.params).id, user);
});
