// POST /api/read/stop — stop following. Three callers, one signed token: a
// mail client's one-click unsubscribe (RFC 8058), the page the email links
// to, and the button on a writer's page. POST only, for the same reason as
// /api/email/unsubscribe: scanners open links.

import { NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase";
import { log } from "@/lib/log";
import { unfollow, verifyStop } from "@/lib/edition/readers";
import { readingPath } from "@/lib/edition/read";
import { back } from "@/lib/edition/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const url = new URL(request.url);
  const form = await request.formData().catch(() => null);
  const pick = (k: string) => String(form?.get(k) ?? url.searchParams.get(k) ?? "");
  const q = { r: pick("r"), e: pick("e"), t: pick("t") };
  const fromPage = form?.has("confirm") ?? false;
  if (!verifyStop(q)) return NextResponse.json({ error: "this link is not valid" }, { status: 400 });
  try {
    await unfollow(serviceClient(), q.r, q.e);
  } catch (err) {
    log.error("reader.stop", err);
    return NextResponse.json({ error: "that did not work — try again" }, { status: 500 });
  }
  if (!fromPage) return NextResponse.json({ ok: true });
  const to = readingPath(pick("to"));
  return to ? back(request, to, { follow: "stopped" }) : back(request, "/follow/stop", { done: "1" });
}
