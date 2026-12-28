// Mail to readers: the link that proves an address, and "there is a new one".
//
// New chapters go out from a scheduled job, not from the publish button, ten
// minutes after they go up. That is the writer's chance to take one back
// before it is in anyone's inbox, and it keeps the button from waiting on a
// few hundred sends.

import type { SupabaseClient } from "@supabase/supabase-js";
import { emailConfigured, sendEmail, type Email, type SendResult } from "../email";
import { CREAM, INK, MUTED, RULE, SANS, SERIF, escape, publicOrigin } from "../daily/email";
import { bookText } from "../typography";
import { log } from "../log";
import { confirmQuery, stopQuery } from "./readers";
import { paragraphs } from "./read";

function layout(o: { eyebrow: string; heading: string; body?: string; href: string; button: string; foot: string }): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${escape(o.heading)}</title></head>
<body style="margin:0;padding:0;background:${CREAM};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${CREAM};">
<tr><td align="center" style="padding:40px 20px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
<tr><td style="font-family:${SANS};font-size:14px;color:${MUTED};padding:0 0 14px;">${escape(o.eyebrow)}</td></tr>
<tr><td style="font-family:${SERIF};font-size:28px;line-height:1.25;color:${INK};padding:0 0 20px;">${escape(o.heading)}</td></tr>
${o.body ? `<tr><td style="font-family:${SERIF};font-size:18px;line-height:1.6;color:${INK};padding:0 0 26px;">${escape(o.body)}</td></tr>` : ""}
<tr><td><a href="${escape(o.href)}" style="display:inline-block;background:${INK};color:${CREAM};font-family:${SANS};font-size:16px;font-weight:600;text-decoration:none;padding:15px 26px;border-radius:4px;">${escape(o.button)}</a></td></tr>
<tr><td style="padding:40px 0 0;"><div style="border-top:1px solid ${RULE};padding-top:14px;font-family:${SANS};font-size:12px;line-height:1.6;color:${MUTED};">${o.foot}</div></td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}

export interface ConfirmMail {
  penName: string;
  origin: string;
  readerId: string;
  editionId: string;
  /** The page they were on, to land them back there. */
  to: string;
}

export function confirmEmail(o: ConfirmMail): Omit<Email, "to"> {
  const href = `${o.origin}/follow/confirm?${confirmQuery(o.readerId, o.editionId)}&to=${encodeURIComponent(o.to)}`;
  const heading = `Follow ${o.penName}`;
  const foot = "The link works for two days, on any device. If you didn't ask for this, ignore it and nothing happens.";
  return {
    subject: `Follow ${o.penName} on Sofar`,
    html: layout({ eyebrow: "Sofar", heading, body: "One tap and you're in. New chapters come to this address.", href, button: "Confirm", foot }),
    text: [heading, "", `Confirm: ${href}`, "", "--", foot].join("\n"),
  };
}

export function chapterEmail(o: {
  penName: string;
  title: string;
  opening: string;
  origin: string;
  slug: string;
  position: number;
  readerId: string;
  editionId: string;
}): Omit<Email, "to"> {
  const title = bookText(o.title);
  const opening = bookText(o.opening);
  const href = `${o.origin}/read/${o.slug}/${o.position}`;
  const q = stopQuery(o.readerId, o.editionId);
  const stop = `${o.origin}/follow/stop?${q}`;
  return {
    subject: `${o.penName}: ${title}`,
    html: layout({
      eyebrow: `New from ${o.penName}`,
      heading: title,
      body: opening,
      href,
      button: "Keep reading",
      foot: `You follow ${escape(o.penName)} on Sofar. <a href="${escape(stop)}" style="color:${MUTED};">Stop following</a>`,
    }),
    text: [`New from ${o.penName}`, "", title, "", opening, "", `Keep reading: ${href}`, "", "--", `Stop following: ${stop}`].join("\n"),
    headers: {
      "List-Unsubscribe": `<${o.origin}/api/read/stop?${q}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

export async function sendConfirm(to: string, o: ConfirmMail, fetcher?: typeof fetch): Promise<SendResult> {
  const result = await sendEmail({ to, ...confirmEmail(o) }, fetcher);
  log.info("reader.confirm.email", { readerId: o.readerId, sent: result.sent, reason: result.sent ? undefined : result.reason });
  return result;
}

const MINUTE = 60_000;
/** Long enough to take a chapter back; short enough that following still feels live. */
const HOLD_MS = 10 * MINUTE;
/** Past this a chapter is not news, whatever kept it from being sent. */
const NEWS_MS = 3 * 24 * 60 * MINUTE;

export interface NotifyReport {
  chapters: number;
  sent: number;
  failed: number;
}

/**
 * Tell followers about the newest chapter of each edition. One email each,
 * however many went up. Each follow is claimed before its email is sent, so
 * two overlapping runs cannot both write to the same person; a send that may
 * work later is handed back for the next run.
 */
export async function notifyFollowers(
  db: SupabaseClient,
  /** editionId: only this one. The tests use it, so a stubbed send can never claim a real follower. */
  opts: { now?: Date; limit?: number; fetcher?: typeof fetch; editionId?: string } = {},
): Promise<NotifyReport> {
  const report: NotifyReport = { chapters: 0, sent: 0, failed: 0 };
  const origin = publicOrigin();
  if (!emailConfigured() || !origin) return report;
  const now = opts.now ?? new Date();
  let left = opts.limit ?? 100;

  let news = db
    .from("published_chapters")
    .select("edition_id, position, title, body_md, editions!inner(slug, pen_name, status)")
    .eq("editions.status", "open")
    .gte("published_at", new Date(now.getTime() - NEWS_MS).toISOString())
    .lte("published_at", new Date(now.getTime() - HOLD_MS).toISOString())
    .order("position", { ascending: false });
  if (opts.editionId) news = news.eq("edition_id", opts.editionId);
  const { data, error } = await news;
  if (error) throw new Error(`new chapters read failed: ${error.code ?? error.message}`);

  const seen = new Set<string>();
  for (const c of data ?? []) {
    const editionId = c.edition_id as string;
    if (seen.has(editionId) || left <= 0) continue;
    seen.add(editionId);
    report.chapters += 1;
    const position = c.position as number;
    const edition = c.editions as unknown as { slug: string; pen_name: string };

    const { data: due, error: de } = await db
      .from("follows")
      .select("id, reader_id, notified_through, readers!inner(email)")
      .eq("edition_id", editionId)
      .lt("notified_through", position)
      .order("created_at", { ascending: true })
      .limit(left);
    if (de) throw new Error(`followers read failed: ${de.code ?? de.message}`);

    for (const f of due ?? []) {
      left -= 1;
      const before = f.notified_through as number;
      const { data: claimed, error: ce } = await db
        .from("follows")
        .update({ notified_through: position })
        .eq("id", f.id)
        .eq("notified_through", before)
        .select("id");
      if (ce) throw new Error(`follower claim failed: ${ce.code ?? ce.message}`);
      if ((claimed ?? []).length === 0) continue;

      const mail = chapterEmail({
        penName: edition.pen_name,
        title: c.title as string,
        opening: paragraphs(c.body_md as string)[0] ?? "",
        origin,
        slug: edition.slug,
        position,
        readerId: f.reader_id as string,
        editionId,
      });
      const to = (f.readers as unknown as { email: string }).email;
      const result = await sendEmail({ to, ...mail }, opts.fetcher).catch(
        (): SendResult => ({ sent: false, reason: "unreachable" }),
      );
      if (result.sent) {
        report.sent += 1;
        continue;
      }
      report.failed += 1;
      // A refused address stays claimed: asking again every few minutes would
      // not change the answer. Anything else — a limit, an outage, our own
      // key being wrong — gets another turn.
      if (!/^resend (?:400|422)$/.test(result.reason)) {
        await db.from("follows").update({ notified_through: before }).eq("id", f.id).eq("notified_through", position);
      }
    }
  }
  if (report.sent || report.failed) log.info("reader.notify", { ...report });
  return report;
}
