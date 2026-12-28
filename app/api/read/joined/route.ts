// GET /api/read/joined — where Checkout sends someone who has just paid. The
// webhook may still be on its way, and a paying reader should not meet a
// locked page, so Stripe is asked now. Safe to load twice.

import { serviceClient } from "@/lib/supabase";
import { log } from "@/lib/log";
import { isMember, membershipConfigured, syncMembership } from "@/lib/edition/billing";
import { readingPath } from "@/lib/edition/read";
import { back, currentReader } from "@/lib/edition/http";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const to = readingPath(new URL(request.url).searchParams.get("to")) ?? "/";
  try {
    const reader = await currentReader();
    if (!reader?.stripe_customer_id || !membershipConfigured()) return back(request, to);
    const status = await syncMembership(serviceClient(), reader.stripe_customer_id);
    return back(request, to, { member: isMember({ member_status: status }) ? "joined" : "waiting" });
  } catch (err) {
    log.error("reader.joined", err);
    return back(request, to, { member: "waiting" });
  }
}
