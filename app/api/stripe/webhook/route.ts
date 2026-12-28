// POST /api/stripe/webhook — subscription changes and paid invoices for
// reader memberships. An error answers 500 so Stripe sends it again;
// everything behind this is safe to repeat.

import { NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase";
import { log } from "@/lib/log";
import { handleEvent, verifyWebhook } from "@/lib/edition/billing";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifyWebhook(raw, request.headers.get("stripe-signature"))) {
    return NextResponse.json({ error: "bad signature" }, { status: 400 });
  }
  try {
    return NextResponse.json({ result: await handleEvent(serviceClient(), JSON.parse(raw)) });
  } catch (err) {
    log.error("stripe.webhook", err);
    return NextResponse.json({ error: "try again" }, { status: 500 });
  }
}
