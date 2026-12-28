// POST /api/read/follow — follow a writer.
//
// With an address: send the link that proves it. The answer is the same
// whether or not we already know that address. Without one, from a reader we
// remember: follow straight away.

import { serviceClient } from "@/lib/supabase";
import { siteOrigin } from "@/lib/site";
import { log } from "@/lib/log";
import { allowSafe, LIMITS } from "@/lib/ratelimit";
import { openEdition, readingPath } from "@/lib/edition/read";
import { ensureReader, follow, hashed, normaliseEmail } from "@/lib/edition/readers";
import { sendConfirm } from "@/lib/edition/mail";
import { back, clientAddress, currentReader } from "@/lib/edition/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const slug = String(form?.get("slug") ?? "");
  const to = readingPath(String(form?.get("to") ?? "")) ?? readingPath(`/read/${slug}`) ?? "/";
  try {
    const db = serviceClient();
    const edition = await openEdition(db, slug);
    if (!edition) return back(request, "/");

    const typed = form?.get("email");
    if (typed === null || typed === undefined) {
      const reader = await currentReader();
      if (!reader) return back(request, to, { follow: "email" });
      await follow(db, reader.id, edition.id);
      return back(request, to, { follow: "done" });
    }

    const email = normaliseEmail(String(typed));
    if (!email) return back(request, to, { follow: "email" });
    const gates = await Promise.all([
      allowSafe(() => db, { action: "follow_email", subject: hashed(email), ...LIMITS.follow_email }),
      allowSafe(() => db, { action: "follow_address", subject: hashed(clientAddress(request.headers)), ...LIMITS.follow_address }),
    ]);
    if (gates.some((g) => !g.allowed)) return back(request, to, { follow: "slow" });

    const readerId = await ensureReader(db, email);
    const result = await sendConfirm(email, {
      penName: edition.pen_name,
      origin: siteOrigin(request.headers, request.url),
      readerId,
      editionId: edition.id,
      to,
    });
    return back(request, to, { follow: result.sent ? "sent" : "problem" });
  } catch (err) {
    log.error("reader.follow", err);
    return back(request, to, { follow: "problem" });
  }
}
