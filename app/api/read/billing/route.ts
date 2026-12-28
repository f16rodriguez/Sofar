// POST /api/read/billing — to Stripe's page for changing a card or cancelling.

import { NextResponse } from "next/server";
import { siteOrigin } from "@/lib/site";
import { log } from "@/lib/log";
import { membershipConfigured, portalUrl } from "@/lib/edition/billing";
import { readingPath } from "@/lib/edition/read";
import { back, currentReader } from "@/lib/edition/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const to = readingPath(String(form?.get("to") ?? "")) ?? "/";
  try {
    const reader = await currentReader();
    const url = reader && membershipConfigured() ? await portalUrl(reader, { origin: siteOrigin(request.headers, request.url), to }) : null;
    return url ? NextResponse.redirect(url, 303) : back(request, to);
  } catch (err) {
    log.error("reader.billing", err);
    return back(request, to, { member: "problem" });
  }
}
