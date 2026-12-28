// Publishing: the name readers see, and what is up. Only for people on the
// SOFAR_PUBLISHERS list; to anyone else this page does not exist.

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { serviceClient } from "@/lib/supabase";
import { bookText } from "@/lib/typography";
import { emailConfigured } from "@/lib/email";
import { editionOf, following, isPublisher } from "@/lib/edition/publish";
import { FREE_CHAPTERS } from "@/lib/edition/read";
import { saveEditionAction, setStatusAction, takeDownAction } from "./actions";

export const metadata = { title: "Sofar — Publish" };
export const dynamic = "force-dynamic";

const PROBLEMS: Record<string, string> = {
  name: "Readers need something to call you.",
  line: "That line has the real name of someone in your book. Say it without the name.",
  address: "That address is too short. Use at least three letters or numbers.",
  taken: "Someone already has that address. Try another.",
};

const rank = (kind: string) => (kind === "prologue" ? 0 : 1);
const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export default async function PublishPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; problem?: string; up?: string; down?: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  if (!isPublisher(user.email)) notFound();
  const { saved, problem, up, down } = await searchParams;

  const db = serviceClient();
  const edition = await editionOf(db, user.id);
  const [{ data: chapters }, { data: published }, stats] = await Promise.all([
    db.from("chapters").select("id, number, title, kind, version").eq("user_id", user.id).eq("status", "canon").neq("kind", "sofar"),
    db.from("published_chapters").select("chapter_id, position, source_version").eq("user_id", user.id),
    edition ? following(db, edition.id) : null,
  ]);
  const live = new Map((published ?? []).map((p) => [p.chapter_id as string, p]));
  const list = (chapters ?? []).sort((a, b) => rank(a.kind) - rank(b.kind) || (a.number ?? 0) - (b.number ?? 0));

  return (
    <main className="page-narrow rise">
      <h1 className="page-title">Publish</h1>
      <p className="lede">
        Your book stays private. Here you choose single chapters for other people to read, one at a time, with
        everyone else&rsquo;s name changed first.
      </p>
      {up === "1" && (
        <p className="reading-note" role="status">
          It&rsquo;s up.{" "}
          {emailConfigured() && "Followers get an email in ten to twenty minutes. Take it down before then and nobody is told."}
        </p>
      )}
      {up === "again" && (
        <p className="reading-note" role="status">
          The new version is up. Followers aren&rsquo;t emailed about rewrites.
        </p>
      )}
      {down && (
        <p className="reading-note" role="status">
          It&rsquo;s down, and the public copy is deleted.
        </p>
      )}

      <section className="settings-section" id="you">
        <h2 className="section-title">What readers see</h2>
        {saved && <p className="saved">Saved.</p>}
        {problem && PROBLEMS[problem] && <p className="problem">{PROBLEMS[problem]}</p>}
        <form action={saveEditionAction} className="form">
          <div className="field">
            <label className="label" htmlFor="pen_name">
              Your name to readers
            </label>
            <span className="hint">Your own, or one you make up. Use a made-up one if being recognised could hurt you or anyone else.</span>
            <input id="pen_name" name="pen_name" className="input" required maxLength={80} defaultValue={edition?.pen_name ?? ""} />
          </div>
          <div className="field">
            <label className="label" htmlFor="line">
              One line about what you&rsquo;re living through
            </label>
            <span className="hint">This is what makes a stranger start. Say what changed, not who you are.</span>
            <input id="line" name="line" className="input" maxLength={200} defaultValue={edition?.line ?? ""} />
          </div>
          {!edition && (
            <div className="field">
              <label className="label" htmlFor="slug">
                Web address
              </label>
              <span className="hint">Letters and numbers. Leave it empty to use your name. It can&rsquo;t be changed later.</span>
              <input id="slug" name="slug" className="input" maxLength={60} autoCapitalize="none" />
            </div>
          )}
          <button type="submit" className="button-quiet">
            Save
          </button>
        </form>
      </section>

      {edition && stats && (
        <>
          <section className="settings-section" id="chapters">
            <h2 className="section-title">Chapters</h2>
            <p className="hint">The first {FREE_CHAPTERS === 3 ? "three" : FREE_CHAPTERS} you put up are free to read. The rest are for members.</p>
            {list.length === 0 ? (
              <p className="lede">Chapters appear here once you&rsquo;ve read them in your book.</p>
            ) : (
              <ul className="people">
                {list.map((c) => {
                  const p = live.get(c.id as string);
                  const newer = p && (c.version as number) > (p.source_version as number);
                  return (
                    <li key={c.id} className="person publish-row">
                      <div>
                        <span className="person-label">{bookText(c.title as string)}</span>
                        <p className="hint">
                          {!p ? "Private" : newer ? "Up, but you've revised it since" : "Up"}
                          {p && edition.status === "closed" && ", hidden while your page is closed"}
                        </p>
                      </div>
                      <div className="row">
                        {(!p || newer) && (
                          <Link className="button-quiet" href={`/publish/${c.id}`}>
                            {p ? "Look at the new version" : "Get it ready"}
                          </Link>
                        )}
                        {p && (
                          <>
                            {edition.status === "open" && (
                              <Link className="button-quiet" href={`/read/${edition.slug}/${p.position}`}>
                                See it
                              </Link>
                            )}
                            <form action={takeDownAction}>
                              <input type="hidden" name="chapter_id" value={c.id as string} />
                              <button type="submit" className="button-quiet">
                                Take it down
                              </button>
                            </form>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="settings-section" id="readers">
            <h2 className="section-title">Readers</h2>
            <p className="lede">
              {stats.followers === 0
                ? "Nobody follows you yet."
                : stats.followers === 1
                  ? "One person follows you."
                  : `${stats.followers} people follow you.`}{" "}
              {stats.creditCents > 0 && `Their memberships have earned you ${dollars(stats.creditCents)} in credit.`}
            </p>
            <p className="hint">Only you see this. Readers don&rsquo;t see a count, and you don&rsquo;t see who they are.</p>
            <div className="row">
              {edition.status === "open" && (
                <Link className="button-quiet" href={`/read/${edition.slug}`}>
                  Open your page
                </Link>
              )}
              <form action={setStatusAction}>
                <input type="hidden" name="status" value={edition.status === "open" ? "closed" : "open"} />
                <button type="submit" className="button-quiet">
                  {edition.status === "open" ? "Hide everything" : "Show it again"}
                </button>
              </form>
            </div>
          </section>
        </>
      )}
    </main>
  );
}
