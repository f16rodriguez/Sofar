// The public edition: names, publishing, following, membership. No model is
// called, no email is sent and no card is charged — Resend and Stripe are
// stubs. The people and the chapters are invented for the test.
//
//   set -a; . ./.env.local; set +a; npm run test:edition
//
// Needs a database with migration 0012. The page checks run when an app is up
// at SOFAR_BASE_URL (default localhost:3000).

import crypto from "node:crypto";
import { serviceClient, anonClient, userClient } from "../lib/supabase";
import { applyNames, findNames, leaks, replacementProblem, undecided, type Decisions } from "../lib/edition/names";
import {
  editionOf, following, isPublisher, preview, publishChapter, saveEdition, saveNames, setEditionStatus, slugFor, takeDown,
  type Edition,
} from "../lib/edition/publish";
import { contents, openChapter, openEdition, readingPath } from "../lib/edition/read";
import {
  READER_COOKIE, confirmQuery, confirmReader, ensureReader, follow, forgetUnconfirmed, isFollowing, normaliseEmail,
  readerCookie, readerFrom, readerIdFrom, stopQuery, unfollow, verifyConfirm, verifyStop,
} from "../lib/edition/readers";
import { checkoutUrl, handleEvent, isMember, splitEvenly, verifyWebhook, writersPool } from "../lib/edition/billing";
import { chapterEmail, confirmEmail, notifyFollowers } from "../lib/edition/mail";
import { decideRevision } from "../lib/pipeline/revision";
import { enqueueAccountDeletion } from "../lib/jobs";

const BASE = (process.env.SOFAR_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
let failed = 0;
const check = (ok: boolean, label: string, detail?: unknown) => {
  if (!ok) failed++;
  console.log(`  ${ok ? "✓" : "✗"} ${label}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
};
const MINUTE = 60_000;
const later = (ms: number) => new Date(Date.now() + ms);

process.env.RESEND_API_KEY = "re_test";
process.env.SOFAR_EMAIL_FROM = "Sofar <new@example.com>";
process.env.SITE_URL ??= "https://sofar.example";
process.env.STRIPE_SECRET_KEY = "sk_test_stub";
process.env.STRIPE_PRICE_READER = "price_stub";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_stub";

// --- names -----------------------------------------------------------------------

const PEOPLE = [
  { label: "Nora Quist", relationship: "wife" },
  { label: "TK", relationship: "friend" },
  { label: "his daughter", relationship: "daughter" },
  { label: "Aunt Bea", relationship: "aunt" },
];
const CHAPTER = {
  title: "The Winter Nora Stopped Calling",
  body: [
    "Nora drove. Nora's phone rang and it was TK, calling from Duluth.",
    `"Go," Nora Quist said. He had told Will twice. Mrs. Okafor laughed. In July they left for the Bank of Tern Lake.`,
    "His daughter slept. Aunt Bea said NORA was right. Bea's truck would not start. Sam Petrie counted the boxes.",
  ].join("\n\n"),
};
const OPTS = { people: PEOPLE, bookName: "Sam Petrie", penName: "Eli Marsh", places: ["Duluth"] };

function names() {
  console.log("names");
  const found = findNames(CHAPTER, OPTS);
  const of = (o: string) => found.find((n) => n.original === o);
  check(of("Nora Quist")?.kind === "person" && of("TK")?.kind === "person" && of("Aunt Bea")?.kind === "person", "everyone the book knows is listed");
  check(!of("his daughter"), "someone the book never names has nothing to change");
  check(of("Will")?.kind === "other" && of("Okafor")?.kind === "other", "so are people it doesn't know, even one called Will", found.map((n) => n.original));
  check(of("Bank of Tern Lake")?.kind === "other" && of("Duluth")?.known === true, "and places, with the known ones marked");
  check(of("Sam Petrie")?.kind === "self", "the writer's own name is listed when they publish under another");
  check(!findNames(CHAPTER, { ...OPTS, penName: "Sam Petrie" }).some((n) => n.kind === "self"), "and not when they publish under it");
  check(!found.some((n) => ["The", "July", "Mrs", "Aunt", "He", "His", "Go", "In", "NORA"].includes(n.original)), "ordinary words are left out");
  const surname = findNames({ title: "x", body: "Then Dana Whitlock left." }, { ...OPTS, people: [{ label: "Dana", relationship: null }] });
  check(surname.some((n) => n.original === "Whitlock" && n.kind === "other"), "a surname the book didn't know still has to be settled");

  const d: Decisions = new Map<string, string | null>([["Nora Quist", null], ["TK", "Bo"], ["Aunt Bea", "Lil"], ["Sam Petrie", "Eli"]]);
  check(undecided(found, d).some((n) => n.original === "Nora Quist"), "a person can't be kept, whatever was saved");
  d.set("Nora Quist", "Will").set("Will", "Ray").set("Okafor", "Hale").set("Bank of Tern Lake", null).set("Duluth", null);
  const rest = undecided(found, d).map((n) => n.original);
  check(rest.length === 0 || rest.every((n) => /Stopped|Calling|Winter/.test(n)), "the rest can", rest);
  const out = applyNames(`${CHAPTER.title}\n\n${CHAPTER.body}`, found, d);
  check(!/Nora|Quist|TK|Bea|Okafor|Petrie|Sam\b/i.test(out), "no form of a changed name survives: first, last, both, capitals, possessive", out);
  check(out.includes("told Ray twice") && out.includes("Will's phone"), "and a replacement is never replaced again");
  check(leaks(out, PEOPLE).length === 0 && leaks("Bea waved.", PEOPLE).length === 1, "the last check finds a real name and passes clean text");
  check(Boolean(replacementProblem("Bea", PEOPLE)) && Boolean(replacementProblem(" ", PEOPLE)) && replacementProblem("Lil", PEOPLE) === null, "a stand-in can't be someone's real name, or nothing");
}

// --- money and links -----------------------------------------------------------------

function money() {
  console.log("money");
  check(writersPool(500) === 318, "$5 leaves writers $3.18", writersPool(500));
  check(writersPool(20) === 0, "a payment smaller than its fee leaves nothing, not a debt", writersPool(20));
  const parts = splitEvenly(318, ["a", "b", "c", "d"]);
  check(parts.reduce((s, p) => s + p.cents, 0) === 318 && Math.max(...parts.map((p) => p.cents)) - Math.min(...parts.map((p) => p.cents)) <= 1, "split evenly, and every cent accounted for", parts);
  check(splitEvenly(318, []).length === 0, "following nobody credits nobody");
  check(isMember({ member_status: "past_due" }) && !isMember({ member_status: "canceled" }) && !isMember(null), "a retrying card keeps access; a cancelled one doesn't");
}

const R = "00000000-0000-4000-8000-0000000000aa";
const E = "00000000-0000-4000-8000-0000000000bb";
function links() {
  console.log("links");
  const q = Object.fromEntries(new URLSearchParams(confirmQuery(R, E)));
  check(verifyConfirm(q) && !verifyConfirm(q, later(3 * 86_400_000)), "a confirm link works for two days, then doesn't");
  check(!verifyConfirm({ ...q, e: R }) && !verifyConfirm({ ...q, x: String(Number(q.x) + 9999) }), "and can't be pointed at another writer or extended");
  const s = Object.fromEntries(new URLSearchParams(stopQuery(R, E)));
  check(verifyStop(s) && !verifyStop({ ...s, t: q.t }) && !verifyConfirm({ ...q, t: s.t }), "a link for one thing is no good for another");
  const c = readerCookie(R);
  check(readerIdFrom(c) === R && readerIdFrom(c.replace(/^0/, "1")) === null && readerIdFrom(c, later(400 * 86_400_000)) === null, "the cookie names one reader, and expires");
  check(normaliseEmail(" A@B.co ") === "a@b.co" && !normaliseEmail("a@b") && !normaliseEmail("a b@c.de") && !normaliseEmail("a@b.co,c@d.co"), "one address, checked");
  check(readingPath("/read/eli-marsh/4") !== null && !readingPath("//evil.example") && !readingPath("/read/x/../../today") && !readingPath("https://evil.example/read/abc"), "redirects only go to reading pages");

  const raw = '{"type":"x"}';
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac("sha256", "whsec_stub").update(`${t}.${raw}`).digest("hex");
  check(verifyWebhook(raw, `t=${t},v1=${v1}`) && !verifyWebhook(`${raw} `, `t=${t},v1=${v1}`) && !verifyWebhook(raw, null), "a webhook must be signed by Stripe");
  check(!verifyWebhook(raw, `t=${t},v1=${v1}`, Date.now() + 10 * MINUTE), "and recent");

  const mail = confirmEmail({ penName: "Eli <b>", origin: "https://sofar.example", readerId: R, editionId: E, to: "/read/eli-marsh" });
  check(!mail.html.includes("Eli <b>") && mail.text.includes("/follow/confirm?r="), "mail escapes the writer's name and carries no address in its link");
  const news = chapterEmail({ penName: "Eli", title: "T", opening: "O", origin: "https://sofar.example", slug: "eli-marsh", position: 2, readerId: R, editionId: E });
  check(news.headers?.["List-Unsubscribe-Post"] === "List-Unsubscribe=One-Click" && news.text.includes("/follow/stop?"), "every chapter email can be stopped in one click");
}

// --- against the database ---------------------------------------------------------------

function resend(status = 200) {
  const to: string[] = [];
  const fetcher = (async (_: string, init?: RequestInit) => {
    to.push(...(JSON.parse(String(init?.body)).to as string[]));
    return new Response("{}", { status });
  }) as unknown as typeof fetch;
  return { to, fetcher };
}

function stripeStub(state: { status: string }) {
  const calls: string[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace("/v1/", "");
    calls.push(`${init?.method} ${path}`);
    if (path === "customers") return Response.json({ id: `cus_${stamp}` });
    if (path === "checkout/sessions") return Response.json({ url: "https://checkout.stripe.example/s" });
    if (path === "subscriptions") return Response.json({ data: state.status === "none" ? [] : [{ status: state.status }] });
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

const stamp = Date.now();

async function database() {
  const db = serviceClient();
  const email = `edition-${stamp}@example.com`;
  const password = `edition-${crypto.randomUUID()}`;
  const { data: created, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !created.user) throw new Error(`auth user: ${error?.message}`);
  const userId = created.user.id;
  const readerIds: string[] = [];
  try {
    await db.from("users").insert({ id: userId, email, book_name: "Sam Petrie", current_city: "Duluth", prior_cities: [] });
    await db.from("memory_people").insert(PEOPLE.map((p) => ({ ...p, user_id: userId, may_name_in_prose: true })));
    const base = { user_id: userId, status: "canon", source_memory_ids: [] };
    const { data: chapters, error: ce } = await db
      .from("chapters")
      .insert([
        { ...base, kind: "prologue", number: 0, title: "Before", body_md: "Nora was already up." },
        ...[1, 2, 3, 4].map((n) => ({ ...base, kind: "chapter", number: n, title: `Part ${n}`, body_md: `Opening of ${n}.\n\nThe secret middle of ${n}, where Nora laughed.` })),
        { ...base, kind: "sofar", title: "So far", body_md: "Still open." },
        { ...base, status: "draft", kind: "chapter", number: 5, title: "Unread", body_md: "Not read yet." },
      ])
      .select("id, number, kind, status");
    if (ce) throw new Error(ce.message);
    const id = (kind: string, number?: number) => chapters!.find((c) => c.kind === kind && (number === undefined || c.number === number))!.id as string;

    console.log("publishing");
    const slug = `eli-marsh-${stamp}`;
    const named = await saveEdition(db, userId, { penName: "Eli Marsh", line: "He left Nora.", slug });
    check(!named.ok && named.reason === "line", "a real name in the public line is refused");
    check((await saveEdition(db, userId, { penName: "Eli Marsh", line: "He moved.", slug })).ok, "a writer sets up a page");
    const edition = (await editionOf(db, userId)) as Edition;
    check(edition.slug === slug && slugFor("Zoë  O'Neil!") === "zoe-o-neil", "with a clean address", [edition.slug, slugFor("Zoë  O'Neil!")]);
    const first = await preview(db, edition, id("prologue"));
    check(first?.text === null && first.waiting.some((n) => n.original === "Nora Quist"), "with a name unsettled there is no public text at all");
    check((await publishChapter(db, edition, id("prologue"), "anything")).ok === false, "and nothing can be published");
    check((await preview(db, edition, id("sofar"))) === null && (await preview(db, edition, id("chapter", 5))) === null, "So far and unread chapters can't be published");
    const wrong = await saveNames(db, edition, id("prologue"), new Map([["Nora Quist", { keep: true, as: "" }]]));
    check(wrong.has("Nora Quist"), "ticking 'keep' on a person is refused, even if the form is forged");
    const clash = await saveNames(db, edition, id("prologue"), new Map([["Nora Quist", { keep: false, as: "Bea" }]]));
    check(clash.has("Nora Quist"), "so is someone else's real name");
    await saveNames(db, edition, id("prologue"), new Map([["Nora Quist", { keep: false, as: "June" }]]));
    await db.from("chapters").insert({ ...base, kind: "chapter", number: 9, title: "The town", body_md: "They left Duluth." });
    const { data: town } = await db.from("chapters").select("id").eq("user_id", userId).eq("number", 9).single();
    const say = async (as: string) => {
      await saveNames(db, edition, town!.id as string, new Map([["Duluth", { keep: true, as }]]));
      return (await preview(db, edition, town!.id as string))?.text?.body;
    };
    check((await say("Elm Bay")) === "They left Elm Bay.", "a typed name beats a 'keep' left ticked");
    check((await say("Elm Bay")) === "They left Duluth.", "ticking 'keep' later brings the real one back");
    await db.from("chapters").delete().eq("id", town!.id as string);
    const ready = await preview(db, edition, id("prologue"));
    check(ready?.text?.body === "June was already up.", "once settled, the text is ready", ready?.text);
    const stale = await publishChapter(db, edition, id("prologue"), "0".repeat(64));
    check(!stale.ok && stale.reason === "changed", "a text other than the one approved is refused");

    const put = async (chapterId: string) => {
      const p = await preview(db, edition, chapterId);
      const undecidedOthers = new Map((p?.waiting ?? []).filter((n) => n.kind !== "person").map((n) => [n.original, { keep: true, as: "" }]));
      await saveNames(db, edition, chapterId, undecidedOthers);
      const q = await preview(db, edition, chapterId);
      return publishChapter(db, edition, chapterId, q?.text?.fingerprint ?? "");
    };
    const results = [await put(id("prologue"))];
    for (const n of [1, 2, 3]) results.push(await put(id("chapter", n)));
    check(results.every((r) => r.ok), "approved, it goes up", results);
    const list = await contents(db, edition.id);
    check(list.map((c) => c.label).join() === "Prologue,I,II,III" && list.map((c) => c.free).join() === "true,true,true,false", "the first three are free", list);
    const { data: own } = await db.from("chapters").select("body_md").eq("id", id("prologue")).single();
    check(own?.body_md === "Nora was already up.", "the private book keeps the real names");

    const { data: rev } = await db
      .from("chapter_revisions")
      .insert({ chapter_id: id("prologue"), user_id: userId, proposed_body_md: "Nora had been up for hours.", rationale: "r" })
      .select("id")
      .single();
    await decideRevision(db, userId, rev!.id as string, "accepted");
    const pub = () => openChapter(db, edition, 1, { reader: null, writerId: null });
    check((await pub())?.text[0] === "June was already up.", "accepting a revision changes nothing in public");
    await put(id("prologue"));
    check((await pub())?.text[0] === "June had been up for hours." && Boolean((await pub())?.chapter.revisedAt), "publishing again does, and says it was rewritten");

    console.log("who can get at it");
    const locked = await openChapter(db, edition, 4, { reader: null, writerId: null });
    check(locked?.locked === true && locked.text.join() === "Opening of 3.", "a stranger gets the opening of a members' chapter and no more", locked);
    check((await openChapter(db, edition, 4, { reader: null, writerId: userId }))?.locked === false, "the writer can read their own");
    const { data: anonRows } = await anonClient().from("published_chapters").select("body_md").eq("edition_id", edition.id);
    check((anonRows ?? []).length === 0, "the public key can't read published text around the page");
    const { data: session } = await anonClient().auth.signInWithPassword({ email, password });
    const mine = userClient(session.session?.access_token ?? "");
    const { data: seen } = await mine.from("published_chapters").select("id").eq("edition_id", edition.id);
    check((seen ?? []).length === 4, "a writer can read their own rows");
    const { error: forged } = await mine.from("published_chapters").insert({
      user_id: userId, edition_id: edition.id, chapter_id: id("chapter", 4), position: 99, kind: "chapter", title: "Nora", body_md: "Nora", source_version: 1,
    });
    check(Boolean(forged), "but can't write one directly, around the name check");
    const { data: who } = await mine.from("readers").select("id");
    check((who ?? []).length === 0, "and can't see who reads");

    console.log("following");
    const address = `reader-${stamp}@example.com`;
    const readerId = await ensureReader(db, address);
    readerIds.push(readerId);
    check((await ensureReader(db, address)) === readerId, "one row per address");
    check((await readerFrom(db, readerCookie(readerId))) === null, "an unconfirmed address is nobody yet");
    await confirmReader(db, readerId);
    await follow(db, readerId, edition.id);
    await follow(db, readerId, edition.id);
    check((await following(db, edition.id)).followers === 1 && (await isFollowing(db, readerId, edition.id)), "following twice is following once");

    const quiet = resend();
    await notifyFollowers(db, { editionId: edition.id, now: later(20 * MINUTE), fetcher: quiet.fetcher });
    check(!quiet.to.includes(address), "a new follower isn't emailed what was already up");
    await put(id("chapter", 4));
    const early = resend();
    await notifyFollowers(db, { editionId: edition.id, fetcher: early.fetcher });
    check(!early.to.includes(address), "a new chapter waits ten minutes, so it can be taken back");
    const down = resend(503);
    await notifyFollowers(db, { editionId: edition.id, now: later(20 * MINUTE), fetcher: down.fetcher });
    const sent = resend();
    await notifyFollowers(db, { editionId: edition.id, now: later(20 * MINUTE), fetcher: sent.fetcher });
    await notifyFollowers(db, { editionId: edition.id, now: later(20 * MINUTE), fetcher: sent.fetcher });
    check(down.to.includes(address) && sent.to.filter((t) => t === address).length === 1, "an outage is retried, and success is sent once", sent.to.length);

    console.log("membership");
    const state = { status: "none" };
    const s = stripeStub(state);
    const reader = (await readerFrom(db, readerCookie(readerId)))!;
    const url = await checkoutUrl(db, reader, { origin: "https://sofar.example", to: `/read/${slug}/4`, fetcher: s.fetcher });
    check(url.startsWith("https://checkout.stripe") && s.calls.join() === "POST customers,POST checkout/sessions", "joining makes a customer, then a checkout", s.calls);
    state.status = "active";
    const customer = `cus_${stamp}`;
    const paid = { type: "invoice.paid", data: { object: { id: `in_${stamp}`, customer, amount_paid: 500, currency: "usd" } } };
    check((await handleEvent(db, paid, s.fetcher)) === "handled" && (await handleEvent(db, paid, s.fetcher)) === "handled", "a paid invoice is handled, twice over");
    check((await following(db, edition.id)).creditCents === 318, "and credits the writer once", await following(db, edition.id));
    const member = await readerFrom(db, readerCookie(readerId));
    check((await openChapter(db, edition, 4, { reader: member, writerId: null }))?.locked === false, "a member reads everything");
    state.status = "canceled";
    await handleEvent(db, { type: "customer.subscription.updated", data: { object: { id: "sub", customer } } }, s.fetcher);
    check((await openChapter(db, edition, 4, { reader: await readerFrom(db, readerCookie(readerId)), writerId: null }))?.locked === true, "once cancelled, they don't");
    check((await handleEvent(db, { type: "invoice.paid", data: { object: { id: "in_x", customer: "cus_other", amount_paid: 500, currency: "usd" } } }, s.fetcher)) === "ignored", "someone else's invoice is ignored");

    await pages(db, edition, readerId);

    console.log("leaving");
    await unfollow(db, readerId, edition.id);
    const { count: kept } = await db.from("readers").select("id", { count: "exact", head: true }).eq("id", readerId);
    check(kept === 1, "a reader with a Stripe record keeps a way to reach it");
    const passing = await ensureReader(db, `passing-${stamp}@example.com`);
    readerIds.push(passing);
    await confirmReader(db, passing);
    await follow(db, passing, edition.id);
    await unfollow(db, passing, edition.id);
    const { count: gone } = await db.from("readers").select("id", { count: "exact", head: true }).eq("id", passing);
    check(gone === 0, "anyone else is forgotten when they stop");
    const never = await ensureReader(db, `never-${stamp}@example.com`);
    readerIds.push(never);
    await db.from("readers").update({ created_at: later(-8 * 86_400_000).toISOString() }).eq("id", never);
    check((await forgetUnconfirmed(db)) >= 1, "and an address nobody confirmed goes after a week");

    await takeDown(db, edition, id("chapter", 1));
    check((await openChapter(db, edition, 2, { reader: null, writerId: null })) === null, "taking a chapter down deletes the public copy");
    check((await put(id("chapter", 1))).ok && (await contents(db, edition.id)).at(-1)?.position === 6, "putting it back up gives it a new place, never an old one");
    await setEditionStatus(db, userId, "closed");
    check((await openEdition(db, slug)) === null, "a closed page is gone");
    await setEditionStatus(db, userId, "open");
    await enqueueAccountDeletion(db, userId);
    check((await openEdition(db, slug)) === null, "asking to delete the account closes it at once");
  } finally {
    await db.auth.admin.deleteUser(userId);
    if (readerIds.length) await db.from("readers").delete().in("id", readerIds);
  }
  const { count } = await db.from("published_chapters").select("id", { count: "exact", head: true }).eq("user_id", userId);
  check(count === 0, "and deleting it leaves nothing public");
  await db.from("member_credits").delete().eq("invoice_id", `in_${stamp}`);
}

async function pages(db: ReturnType<typeof serviceClient>, edition: Edition, readerId: string) {
  console.log("pages");
  if (!(await fetch(`${BASE}/api/health`).then((r) => r.ok).catch(() => false))) {
    console.log(`  - skipped: nothing running at ${BASE}`);
    return;
  }
  const get = async (path: string, cookie?: string) => {
    const res = await fetch(`${BASE}${path}`, { redirect: "manual", headers: cookie ? { cookie } : {} });
    // React marks the seam between two pieces of text; a reader never sees it.
    return { status: res.status, html: (await res.text()).replaceAll("<!-- -->", ""), headers: res.headers };
  };
  const post = (path: string, body: Record<string, string>, cookie?: string) =>
    fetch(`${BASE}${path}`, { method: "POST", redirect: "manual", body: new URLSearchParams(body), headers: cookie ? { cookie } : {} });
  const path = `/read/${edition.slug}`;
  const home = await get(path);
  check(home.status === 200 && home.html.includes("Eli Marsh") && !/Nora|Petrie/.test(home.html), "the writer's page shows their chosen name and no real ones", home.status);
  const free = await get(`${path}/2`);
  check(free.status === 200 && free.html.includes("secret middle of 1") && free.html.includes("June"), "a free chapter opens");
  const shut = await get(`${path}/4`);
  check(shut.status === 200 && shut.html.includes("Opening of 3.") && !shut.html.includes("secret middle"), "a members' chapter never sends the rest to a stranger");
  await db.from("readers").update({ member_status: "active" }).eq("id", readerId);
  const cookie = `${READER_COOKIE}=${readerCookie(readerId)}`;
  check((await get(`${path}/4`, cookie)).html.includes("secret middle of 3"), "and does to a member");
  await db.from("readers").update({ member_status: "none" }).eq("id", readerId);
  check((await get(`${path}/99`)).status === 404 && (await get("/read/nobody-here")).status === 404, "what isn't there is a 404");
  check((await get("/publish")).status === 307, "publishing needs a signed-in writer");

  const q = Object.fromEntries(new URLSearchParams(confirmQuery(readerId, edition.id)));
  const page = await get(`/follow/confirm?${new URLSearchParams(q)}`);
  check(page.status === 200 && page.html.includes("Follow Eli Marsh") && !page.headers.get("set-cookie")?.includes(READER_COOKIE), "opening a confirm link asks, and does nothing by itself");
  const yes = await post("/api/read/confirm", { ...q, to: `${path}/2` });
  const set = yes.headers.get("set-cookie") ?? "";
  check(yes.status === 303 && (yes.headers.get("location") ?? "").includes(`${path}/2?follow=done`) && /HttpOnly/i.test(set) && set.includes(READER_COOKIE), "the button confirms and lands them back where they were", yes.headers.get("location"));
  check((await post("/api/read/confirm", { ...q, t: "forged" })).headers.get("set-cookie")?.includes(READER_COOKIE) !== true, "a forged one gets no cookie");
  check((await post("/api/read/stop", { r: readerId, e: edition.id, t: "forged" })).status === 400, "nor can anyone stop someone else's follow");
  check((await fetch(`${BASE}/api/stripe/webhook`, { method: "POST", body: "{}" })).status === 400, "an unsigned webhook is refused");
}

async function main() {
  process.env.SOFAR_PUBLISHERS = "a@example.com, B@example.com";
  check(isPublisher("b@example.com") && !isPublisher("c@example.com"), "only chosen writers may publish");
  delete process.env.SOFAR_PUBLISHERS;
  check(!isPublisher("a@example.com"), "and with no list, nobody");
  names();
  money();
  links();
  await database();
  console.log(failed ? `\n${failed} failed` : "\nedition: all passed");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
