// One chapter on its way out. Names first; then the exact public text; then
// the button. The text is not shown until every name is settled, because
// until then there is no public text.

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { serviceClient } from "@/lib/supabase";
import { bookText } from "@/lib/typography";
import { editionOf, isPublisher, preview } from "@/lib/edition/publish";
import { paragraphs } from "@/lib/edition/read";
import { publishAction } from "../actions";
import NamesForm, { type NameRow } from "./NamesForm";

export const metadata = { title: "Sofar — Publish a chapter" };
export const dynamic = "force-dynamic";

const PROBLEMS: Record<string, string> = {
  read: "Tick the box once you've read it.",
  changed: "The text changed after you opened this page, so nothing was published. This is the new version.",
  names: "There's a name still to settle, so nothing was published.",
};

export default async function PublishChapterPage({
  params,
  searchParams,
}: {
  params: Promise<{ chapterId: string }>;
  searchParams: Promise<{ problem?: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  if (!isPublisher(user.email)) notFound();
  const [{ chapterId }, { problem }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(chapterId)) notFound();

  const db = serviceClient();
  const edition = await editionOf(db, user.id);
  if (!edition) redirect("/publish");
  const p = await preview(db, edition, chapterId);
  if (!p) notFound();

  const rows: NameRow[] = p.found.map((n) => {
    const decided = p.decisions.has(n.original);
    const as = p.decisions.get(n.original) ?? "";
    return {
      original: n.original,
      kind: n.kind,
      note: n.note,
      as: as || (n.kind === "self" && !decided ? edition.pen_name.split(/\s+/)[0] : ""),
      // Places they already told the book about start ticked; an unknown name never does.
      keep: decided ? !as : Boolean(n.known),
    };
  });

  return (
    <main className="page-narrow rise">
      <p className="reading-by">
        <Link href="/publish">All chapters</Link>
      </p>
      <h1 className="page-title">Get this chapter ready</h1>

      {rows.length > 0 && (
        <section className="settings-section" id="names">
          <h2 className="section-title">Change the names</h2>
          <p className="lede">Your own book keeps the real ones. Whatever you choose is used in every chapter you publish.</p>
          {p.text ? (
            <details>
              <summary className="details">
                {rows.length === 1 ? "One name settled" : `${rows.length} names settled`}. Open to change
              </summary>
              <NamesForm chapterId={chapterId} rows={rows} />
            </details>
          ) : (
            <NamesForm chapterId={chapterId} rows={rows} />
          )}
        </section>
      )}

      {p.text && (
        <section className="settings-section" id="text">
          <h2 className="section-title">What readers will see</h2>
          {problem && PROBLEMS[problem] && <p className="problem">{PROBLEMS[problem]}</p>}
          <article className="chapter">
            <div className="chapter-rib" aria-hidden="true" />
            <h3 className="chapter-title">{bookText(p.text.title)}</h3>
            {paragraphs(p.text.body).map((t, i) => (
              <p key={i} className="chapter-p">
                {bookText(t)}
              </p>
            ))}
          </article>
          <form action={publishAction} className="form">
            <input type="hidden" name="chapter_id" value={chapterId} />
            <input type="hidden" name="fingerprint" value={p.text.fingerprint} />
            <label className="option">
              <input type="checkbox" name="read" required />
              I&rsquo;ve read this as a stranger would. No child can be identified from it, and nobody in it would be
              harmed by it being public.
            </label>
            <button type="submit" className="button-ink">
              Publish this
            </button>
          </form>
        </section>
      )}
    </main>
  );
}
