// One published chapter. A locked one sends its opening paragraph and no
// more: the rest never reaches the browser of someone who cannot read it.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { serviceClient } from "@/lib/supabase";
import { bookText } from "@/lib/typography";
import { openChapter, openEdition } from "@/lib/edition/read";
import { isFollowing } from "@/lib/edition/readers";
import { currentReader } from "@/lib/edition/http";
import { FollowBox, Gate, Masthead, Note, type Notes } from "../../Reading";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string; position: string }>; searchParams: Promise<Notes> };

const asPosition = (s: string) => (/^\d{1,4}$/.test(s) ? Number(s) : -1);
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug, position } = await params;
  const db = serviceClient();
  const edition = await openEdition(db, slug);
  const opened = edition && (await openChapter(db, edition, asPosition(position), { reader: null, writerId: null }));
  if (!edition || !opened) return { title: "Sofar" };
  const title = bookText(opened.chapter.title);
  const opening = bookText(opened.text[0] ?? "");
  const description = opening.length > 200 ? `${opening.slice(0, 199).trimEnd()}…` : opening;
  return {
    title: `${title} — ${edition.pen_name}`,
    description,
    openGraph: { title, description, siteName: "Sofar", type: "article" },
  };
}

export default async function ChapterPage({ params, searchParams }: Params) {
  const { slug, position } = await params;
  const db = serviceClient();
  const edition = await openEdition(db, slug);
  if (!edition) notFound();
  const [reader, user, notes] = await Promise.all([currentReader(), currentUser(), searchParams]);
  const opened = await openChapter(db, edition, asPosition(position), { reader, writerId: user?.id ?? null });
  if (!opened) notFound();
  const { chapter, next, text, locked } = opened;
  const here = `/read/${edition.slug}/${chapter.position}`;
  const following = reader ? await isFollowing(db, reader.id, edition.id) : false;

  return (
    <>
      <Masthead />
      <main className="book rise">
        <p className="reading-by">
          <Link href={`/read/${edition.slug}`}>{edition.pen_name}</Link>
        </p>
        <Note notes={notes} />
        <article className="chapter">
          <div className="chapter-rib" aria-hidden="true" />
          <div className="chapter-head">
            <span className={chapter.numbered ? "chapter-num" : "chapter-label"}>{chapter.label}</span>
          </div>
          <h1 className="chapter-title">{bookText(chapter.title)}</h1>
          {text.map((p, i) => (
            <p key={i} className="chapter-p">
              {bookText(p)}
            </p>
          ))}
          {!locked && chapter.revisedAt && <p className="reading-revised">Rewritten {day(chapter.revisedAt)}</p>}
        </article>

        {locked ? (
          <Gate edition={edition} to={here} reader={reader} />
        ) : (
          next && (
            <Link className="reading-next" href={`/read/${edition.slug}/${next.position}`}>
              <span className="hint">Next</span>
              <span className="contents-title">{bookText(next.title)}</span>
            </Link>
          )
        )}
        {!locked && <FollowBox edition={edition} to={here} reader={reader} following={following} />}
        <p className="reading-foot">Written with AI from what {edition.pen_name} said. Other people&rsquo;s names are changed.</p>
      </main>
    </>
  );
}
