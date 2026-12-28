// POST /api/read/confirm — the button on /follow/confirm. Proves the address,
// follows the writer, and remembers this browser.

import { serviceClient } from "@/lib/supabase";
import { log } from "@/lib/log";
import { confirmReader, follow, verifyConfirm } from "@/lib/edition/readers";
import { readingPath } from "@/lib/edition/read";
import { back, remember } from "@/lib/edition/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const field = (k: string) => String(form?.get(k) ?? "");
  const q = { r: field("r"), e: field("e"), x: field("x"), t: field("t") };
  if (!verifyConfirm(q)) return back(request, "/follow/confirm");
  try {
    const db = serviceClient();
    // The row can be gone: an address nobody confirmed for a week is deleted.
    if (!(await confirmReader(db, q.r))) return back(request, "/follow/confirm");
    await follow(db, q.r, q.e);
    return remember(back(request, readingPath(field("to")) ?? "/", { follow: "done" }), q.r);
  } catch (err) {
    log.error("reader.confirm", err);
    return back(request, "/follow/confirm", { problem: "1" });
  }
}
