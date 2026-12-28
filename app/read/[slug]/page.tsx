// A writer's public page: who they are, what is up, and a way to follow.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { serviceClient } from "@/lib/supabase";
import { bookText } from "@/lib/typography";
import { contents, openEdition } from "@/lib/edition/read";
import { isFollowing } from "@/lib/edition/readers";
import { isMember } from "@/lib/edition/billing";
import { currentReader } from "@/lib/edition/http";
import { FollowBox, Masthead, Note, type Notes } from "../Reading";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string }>; searchParams: Promise<Notes> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const edition = await openEdition(serviceClient(), (await params).slug);
  if (!edition) return { title: "Sofar" };
  const description = edition.line ? bookText(edition.line) : `${edition.pen_name}, on Sofar.`;
  return { title: `${edition.pen_name} — Sofar`, description, openGraph: { title: edition.pen_name, description } };
}

export default async function EditionPage({ params, searchParams }: Params) {
  const { slug } = await params;
  const db = serviceClient();
  const edition = await openEdition(db, slug);
  if (!edition) notFound();
  const [list, reader, notes] = await Promise.all([contents(db, edition.id), currentReader(), searchParams]);
  const following = reader ? await isFollowing(db, reader.id, edition.id) : false;
  const member = isMember(reader);

  return (
    <>
      <Masthead />
      <main className="book rise">
        <header className="book-head">
          <h1 className="book-title">{edition.pen_name}</h1>
          {edition.line && <p className="lede">{bookText(edition.line)}</p>}
        </header>
        <Note notes={notes} />
        {list.length === 0 ? (
          <p className="lede">Nothing is up yet.</p>
        ) : (
          <nav className="contents" aria-label="Chapters">
            <ol>
              {list.map((c) => (
                <li key={c.position}>
                  <Link href={`/read/${edition.slug}/${c.position}`}>
                    <span className="contents-num">{c.label}</span>
                    <span className="contents-title">{bookText(c.title)}</span>
                    {!c.free && !member && <span className="flag">Members</span>}
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <FollowBox edition={edition} to={`/read/${edition.slug}`} reader={reader} following={following} />
        <p className="reading-foot">Written with AI from what {edition.pen_name} said. Other people&rsquo;s names are changed.</p>
      </main>
    </>
  );
}
