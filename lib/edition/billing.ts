// The reader membership: one monthly price, follow as many writers as you
// like, and part of it shared between the writers that reader follows.
//
// Stripe over HTTP, no SDK — four calls and a signature check. Off until its
// three variables are set; until then members-only chapters say so.
//
// Whether someone is a member is asked of Stripe each time something changes,
// never read out of the event that announced it: events arrive late, twice
// and out of order, and the subscription itself is only ever one thing.

import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { log } from "../log";
import type { Reader } from "./readers";

/** What the pages say. The price that is charged is STRIPE_PRICE_READER; keep them equal. */
export const MEMBERSHIP_USD = 5;
/** Writers' part of what is left after card fees. */
export const WRITER_SHARE = 0.7;
/** Stripe's US card rate, 2.9% + 30¢. An estimate: the real fee varies by card. */
const CARD_FEE = { rate: 0.029, fixedCents: 30 };

/** past_due stays in: Stripe is still retrying the card, and a lapsed card is not a decision to leave. */
const MEMBER = new Set(["active", "trialing", "past_due"]);
export const isMember = (r: Pick<Reader, "member_status"> | null): boolean => Boolean(r && MEMBER.has(r.member_status));

export function membershipConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_READER && process.env.STRIPE_WEBHOOK_SECRET);
}

async function stripe<T>(
  method: "GET" | "POST",
  path: string,
  params: Record<string, string>,
  opts: { fetcher?: typeof fetch; idempotencyKey?: string } = {},
): Promise<T> {
  const query = new URLSearchParams(params).toString();
  const url = `https://api.stripe.com/v1/${path}${method === "GET" && query ? `?${query}` : ""}`;
  const res = await (opts.fetcher ?? fetch)(url, {
    method,
    headers: {
      authorization: `Bearer ${process.env.STRIPE_SECRET_KEY ?? ""}`,
      ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      ...(opts.idempotencyKey ? { "idempotency-key": opts.idempotencyKey } : {}),
    },
    body: method === "POST" ? query : undefined,
  });
  // The body of a Stripe error can repeat the customer's email. Status only.
  if (!res.ok) throw new Error(`stripe ${path.split("/")[0]} ${res.status}`);
  return (await res.json()) as T;
}

/** The customer is made before checkout, so every later event can be traced to a reader. */
async function ensureCustomer(db: SupabaseClient, reader: Reader, fetcher?: typeof fetch): Promise<string> {
  if (reader.stripe_customer_id) return reader.stripe_customer_id;
  const customer = await stripe<{ id: string }>(
    "POST",
    "customers",
    { email: reader.email, "metadata[reader_id]": reader.id },
    { fetcher, idempotencyKey: `reader-customer-${reader.id}` },
  );
  const { error } = await db.from("readers").update({ stripe_customer_id: customer.id }).eq("id", reader.id);
  if (error) throw new Error(`customer save failed: ${error.code ?? error.message}`);
  return customer.id;
}

/** Where to send a reader to pay. */
export async function checkoutUrl(
  db: SupabaseClient,
  reader: Reader,
  opts: { origin: string; to: string; fetcher?: typeof fetch },
): Promise<string> {
  const customer = await ensureCustomer(db, reader, opts.fetcher);
  const session = await stripe<{ url: string }>(
    "POST",
    "checkout/sessions",
    {
      mode: "subscription",
      customer,
      "line_items[0][price]": process.env.STRIPE_PRICE_READER ?? "",
      "line_items[0][quantity]": "1",
      success_url: `${opts.origin}/api/read/joined?to=${encodeURIComponent(opts.to)}`,
      cancel_url: `${opts.origin}${opts.to}`,
    },
    { fetcher: opts.fetcher },
  );
  return session.url;
}

/** Stripe's own page for changing a card or cancelling. */
export async function portalUrl(reader: Reader, opts: { origin: string; to: string; fetcher?: typeof fetch }): Promise<string | null> {
  if (!reader.stripe_customer_id) return null;
  const session = await stripe<{ url: string }>(
    "POST",
    "billing_portal/sessions",
    { customer: reader.stripe_customer_id, return_url: `${opts.origin}${opts.to}` },
    { fetcher: opts.fetcher },
  );
  return session.url;
}

/** Ask Stripe where this customer stands and write that down. */
export async function syncMembership(db: SupabaseClient, customerId: string, fetcher?: typeof fetch): Promise<string> {
  const { data } = await stripe<{ data: { status: string }[] }>(
    "GET",
    "subscriptions",
    { customer: customerId, status: "all", limit: "20" },
    { fetcher },
  );
  const status = data.find((s) => MEMBER.has(s.status))?.status ?? data[0]?.status ?? "none";
  const { error } = await db.from("readers").update({ member_status: status }).eq("stripe_customer_id", customerId);
  if (error) throw new Error(`membership save failed: ${error.code ?? error.message}`);
  return status;
}

// --- the split ----------------------------------------------------------------

/** What writers share from one payment, after the estimated card fee. */
export function writersPool(paidCents: number): number {
  const net = paidCents - Math.round(paidCents * CARD_FEE.rate) - CARD_FEE.fixedCents;
  return Math.max(0, Math.floor(net * WRITER_SHARE));
}

/**
 * Evenly between the writers this reader follows. Not by time spent reading:
 * that pays for drama, and the cheapest drama is someone else's secret. Odd
 * cents go to whoever was followed first, so the parts always sum to the pool.
 */
export function splitEvenly(poolCents: number, editionIds: string[]): { editionId: string; cents: number }[] {
  if (editionIds.length === 0) return [];
  const each = Math.floor(poolCents / editionIds.length);
  const odd = poolCents - each * editionIds.length;
  return editionIds.map((editionId, i) => ({ editionId, cents: each + (i < odd ? 1 : 0) }));
}

async function credit(db: SupabaseClient, reader: { id: string }, invoice: { id: string; amount_paid: number }): Promise<void> {
  // Stripe retries. The first delivery settles who was followed that month.
  const { data: done, error } = await db.from("member_credits").select("id").eq("invoice_id", invoice.id).limit(1);
  if (error) throw new Error(`credit check failed: ${error.code ?? error.message}`);
  if ((done ?? []).length > 0) return;
  const { data: follows, error: fe } = await db
    .from("follows")
    .select("edition_id")
    .eq("reader_id", reader.id)
    .order("created_at", { ascending: true });
  if (fe) throw new Error(`follows read failed: ${fe.code ?? fe.message}`);
  const parts = splitEvenly(writersPool(invoice.amount_paid), (follows ?? []).map((f) => f.edition_id as string)).filter((p) => p.cents > 0);
  if (parts.length === 0) return;
  const { error: ie } = await db.from("member_credits").insert(
    parts.map((p) => ({ reader_id: reader.id, edition_id: p.editionId, invoice_id: invoice.id, cents: p.cents })),
  );
  // Two deliveries at once: the other one wrote the same rows.
  if (ie && ie.code !== "23505") throw new Error(`credit save failed: ${ie.code ?? ie.message}`);
}

// --- events -------------------------------------------------------------------

/** Stripe signs the raw body with the time it sent it; five minutes is their own tolerance. */
export function verifyWebhook(raw: string, header: string | null, now = Date.now()): boolean {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const parts = header.split(",").map((p) => p.split("=", 2) as [string, string]);
  const t = parts.find(([k]) => k === "t")?.[1];
  if (!t || Math.abs(now / 1000 - Number(t)) > 300) return false;
  const expected = Buffer.from(crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex"));
  return parts
    .filter(([k]) => k === "v1")
    .some(([, v]) => {
      const given = Buffer.from(v ?? "");
      return given.length === expected.length && crypto.timingSafeEqual(given, expected);
    });
}

interface StripeEvent {
  type: string;
  data: { object: { id: string; customer?: string | null; amount_paid?: number; currency?: string } };
}

export async function handleEvent(db: SupabaseClient, event: StripeEvent, fetcher?: typeof fetch): Promise<"handled" | "ignored"> {
  if (!event.type.startsWith("customer.subscription.") && event.type !== "invoice.paid") return "ignored";
  const { customer, id, amount_paid, currency } = event.data.object;
  if (!customer) return "ignored";
  const { data: reader, error } = await db.from("readers").select("id").eq("stripe_customer_id", customer).maybeSingle();
  if (error) throw new Error(`reader lookup failed: ${error.code ?? error.message}`);
  // The Stripe account may bill for other things. Not ours, not an error.
  if (!reader) return "ignored";

  const status = await syncMembership(db, customer, fetcher);
  if (event.type === "invoice.paid" && currency === "usd" && (amount_paid ?? 0) > 0) {
    await credit(db, { id: reader.id as string }, { id, amount_paid: amount_paid as number });
  }
  log.info("membership.event", { readerId: reader.id, type: event.type, status });
  return "handled";
}
