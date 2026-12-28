// POST /api/read/join — to Stripe Checkout. Stripe is asked first whether
// this reader already pays, so a stale page cannot sell a second membership.

import { NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase";
import { siteOrigin } from "@/lib/site";
import { log } from "@/lib/log";
import { allowSafe, LIMITS } from "@/lib/ratelimit";
import { checkoutUrl, isMember, membershipConfigured, syncMembership } from "@/lib/edition/billing";
import { readingPath } from "@/lib/edition/read";
import { back, currentReader } from "@/lib/edition/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const to = readingPath(String(form?.get("to") ?? "")) ?? "/";
  try {
    const reader = await currentReader();
    if (!reader) return back(request, to, { follow: "email" });
    if (!membershipConfigured()) return back(request, to);
    const db = serviceClient();
    const gate = await allowSafe(() => db, { action: "reader_billing", subject: reader.id, ...LIMITS.reader_billing });
    if (!gate.allowed) return back(request, to, { member: "slow" });
    if (reader.stripe_customer_id) {
      const status = await syncMembership(db, reader.stripe_customer_id);
      if (isMember({ member_status: status })) return back(request, to);
    }
    return NextResponse.redirect(await checkoutUrl(db, reader, { origin: siteOrigin(request.headers, request.url), to }), 303);
  } catch (err) {
    log.error("reader.join", err);
    return back(request, to, { member: "problem" });
  }
}
