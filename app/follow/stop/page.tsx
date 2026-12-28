// Stop following, from the link at the foot of an email. No sign-in: the
// signed link says whose it is. Asks once, for the same reason as confirm.

import { serviceClient } from "@/lib/supabase";
import { verifyStop } from "@/lib/edition/readers";
import { Masthead } from "../../read/Reading";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sofar — Stop following", referrer: "no-referrer" as const };

export default async function Stop({
  searchParams,
}: {
  searchParams: Promise<{ r?: string; e?: string; t?: string; done?: string }>;
}) {
  const q = await searchParams;
  const valid = verifyStop(q);
  const { data: edition } = valid
    ? await serviceClient().from("editions").select("pen_name").eq("id", q.e).maybeSingle()
    : { data: null };

  return (
    <>
      <Masthead />
      <main className="page-narrow rise">
        {q.done ? (
          <>
            <h1 className="page-title">You&rsquo;ve stopped following.</h1>
            <p className="lede">No more emails. If you pay for a membership, stopping here doesn&rsquo;t cancel it. Do that at the foot of any writer&rsquo;s page, under Change or cancel.</p>
          </>
        ) : valid ? (
          <>
            <h1 className="page-title">Stop following {edition ? String(edition.pen_name) : "this writer"}?</h1>
            <form action="/api/read/stop" method="post">
              {(["r", "e", "t"] as const).map((k) => (
                <input key={k} type="hidden" name={k} value={q[k] ?? ""} />
              ))}
              <button type="submit" name="confirm" value="1" className="button-ink">
                Stop following
              </button>
            </form>
          </>
        ) : (
          <>
            <h1 className="page-title">This link isn&rsquo;t valid.</h1>
            <p className="lede">Use the link in the most recent email.</p>
          </>
        )}
      </main>
    </>
  );
}
