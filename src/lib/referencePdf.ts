import { Worker } from "node:worker_threads";
import { join } from "node:path";
import { pagesLimit } from "./uploads";
import { positive, RequestError } from "./security";

let busy = false;
type Rendered = { count: number; text?: string; printedTotal?: string; image?: Uint8Array };
export async function referencePdf(bytes: Buffer, page = 0, forceImage = false): Promise<Rendered> {
  if (bytes.length > positive("UPLOAD_BYTES", 3000000, 3000000))
    throw new RequestError(413);
  if (busy) throw new RequestError(429, 3);
  busy = true;
  let worker: Worker | undefined;
  try {
    worker = new Worker(
      join(process.cwd(), "src", "lib", "referenceWorker.mjs"),
      {
        workerData: {
          bytes,
          page, forceImage,
          pages: pagesLimit(),
          decoded: positive("UPLOAD_DECODED_BYTES", 64000000, 80000000),
          side: positive("UPLOAD_DIMENSION", 6000, 8000),
        },
        resourceLimits: { maxOldGenerationSizeMb: 192, stackSizeMb: 4 },
        env: {},
        execArgv: [],
        stdout: true,
        stderr: true,
      },
    );
    const task = worker;
    return await new Promise<Rendered>((resolve, reject) => {
      const timer = setTimeout(() => reject(new RequestError(408)), 12000);
      task.once("message", (m) => {
        clearTimeout(timer);
        if (m.error) reject(new RequestError(m.error, undefined, m.kind));
        else resolve(m);
      });
      task.once("error", () => {
        clearTimeout(timer);
        reject(new RequestError(503));
      });
      task.once("exit", () => {
        clearTimeout(timer);
        reject(new RequestError(503));
      });
    });
  } finally {
    await worker?.terminate();
    busy = false;
  }
}
