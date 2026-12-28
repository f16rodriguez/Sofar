// The link in the first email. It asks once, with a button, because opening
// a link is not a decision — mail scanners open them too.

import { serviceClient } from "@/lib/supabase";
import { verifyConfirm } from "@/lib/edition/readers";
import { Masthead } from "../../read/Reading";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sofar — Follow", referrer: "no-referrer" as const };

export default async function Confirm({
  searchParams,
}: {
  searchParams: Promise<{ r?: string; e?: string; x?: string; t?: string; to?: string; problem?: string }>;
}) {
  const q = await searchParams;
  const { data: edition } = verifyConfirm(q)
    ? await serviceClient().from("editions").select("pen_name").eq("id", q.e).eq("status", "open").maybeSingle()
    : { data: null };

  return (
    <>
      <Masthead />
      <main className="page-narrow rise">
        {edition ? (
          <>
            <h1 className="page-title">Follow {String(edition.pen_name)}</h1>
            <p className="lede">New chapters will come to this email address. You can stop from any of them.</p>
            <form action="/api/read/confirm" method="post">
              {(["r", "e", "x", "t", "to"] as const).map((k) => (
                <input key={k} type="hidden" name={k} value={q[k] ?? ""} />
              ))}
              <button type="submit" className="button-ink">
                Confirm
              </button>
            </form>
          </>
        ) : (
          <>
            <h1 className="page-title">{q.problem ? "That didn’t go through." : "This link has expired."}</h1>
            <p className="lede">Go back to the page you were reading and ask for a new one.</p>
          </>
        )}
      </main>
    </>
  );
}
