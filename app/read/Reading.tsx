// The parts every public page shares: the header, and the one box that asks
// for something — follow, confirm, or become a member. Server-rendered forms;
// nothing here needs a script.

import Link from "next/link";
import { emailConfigured } from "@/lib/email";
import { isMember, membershipConfigured, MEMBERSHIP_USD } from "@/lib/edition/billing";
import { stopQuery, type Reader } from "@/lib/edition/readers";
import type { Edition } from "@/lib/edition/publish";

export function Masthead() {
  return (
    <header className="masthead">
      <div className="masthead-wrap">
        <Link className="wordmark" href="/" aria-label="Sofar">
          <span className="rib" aria-hidden="true" />
          Sofar
        </Link>
      </div>
    </header>
  );
}

export interface Notes {
  follow?: string;
  member?: string;
}

const FOLLOW_NOTES: Record<string, string> = {
  sent: "Check your email and tap the link. It works for two days.",
  done: "You're following. New chapters will come by email.",
  stopped: "You've stopped following. No more emails.",
  email: "That doesn't look like an email address. Try it again.",
  slow: "That's a few tries in a row. Check your inbox and spam; the last link still works.",
  problem: "That didn't go through. Try again in a minute.",
};
const MEMBER_NOTES: Record<string, string> = {
  joined: "You're a member. Everything here is open.",
  waiting: "Your payment is still going through. Reload in a minute.",
  slow: "That's a few tries in a row. Try again in an hour.",
  problem: "That didn't go through, and you haven't been charged. Try again in a minute.",
};

export function Note({ notes }: { notes: Notes }) {
  const text = (notes.member && MEMBER_NOTES[notes.member]) || (notes.follow && FOLLOW_NOTES[notes.follow]);
  return text ? (
    <p className="reading-note" role="status">
      {text}
    </p>
  ) : null;
}

function EmailForm({ edition, to, button }: { edition: Edition; to: string; button: string }) {
  return (
    <form action="/api/read/follow" method="post" className="follow-form">
      <input type="hidden" name="slug" value={edition.slug} />
      <input type="hidden" name="to" value={to} />
      <label className="hint" htmlFor="follow-email">
        Your email
      </label>
      <div className="follow-row">
        <input id="follow-email" className="input" type="email" name="email" required autoComplete="email" placeholder="you@example.com" />
        <button type="submit" className="button-ink">
          {button}
        </button>
      </div>
    </form>
  );
}

export function FollowBox({ edition, to, reader, following }: { edition: Edition; to: string; reader: Reader | null; following: boolean }) {
  if (!emailConfigured()) return null;
  if (!reader) {
    return (
      <aside className="follow">
        <h2 className="section-title">Follow {edition.pen_name}</h2>
        <p className="hint">New chapters by email, and nothing else. Already following? Use the same address to sign in here.</p>
        <EmailForm edition={edition} to={to} button="Follow" />
      </aside>
    );
  }
  return (
    <aside className="follow">
      {following ? (
        <form action={`/api/read/stop?${stopQuery(reader.id, edition.id)}`} method="post" className="follow-line">
          <input type="hidden" name="to" value={to} />
          <span>You follow {edition.pen_name}.</span>
          <button type="submit" name="confirm" value="1" className="button-quiet">
            Stop following
          </button>
        </form>
      ) : (
        <form action="/api/read/follow" method="post" className="follow-line">
          <input type="hidden" name="slug" value={edition.slug} />
          <input type="hidden" name="to" value={to} />
          <span>New chapters by email, and nothing else.</span>
          <button type="submit" className="button-ink">
            Follow {edition.pen_name}
          </button>
        </form>
      )}
      {reader.stripe_customer_id && isMember(reader) && (
        <form action="/api/read/billing" method="post" className="follow-line">
          <input type="hidden" name="to" value={to} />
          <span>You&rsquo;re a member, ${MEMBERSHIP_USD} a month.</span>
          <button type="submit" className="button-quiet">
            Change or cancel
          </button>
        </form>
      )}
    </aside>
  );
}

/** At the point where a members-only chapter stops. */
export function Gate({ edition, to, reader }: { edition: Edition; to: string; reader: Reader | null }) {
  const open = membershipConfigured() && emailConfigured();
  return (
    <aside className="gate">
      <h2 className="section-title">The rest is for members</h2>
      {!open ? (
        <p className="lede">Membership isn&rsquo;t open yet. The first three chapters are free to read.</p>
      ) : reader ? (
        <>
          <p className="lede">${MEMBERSHIP_USD} a month opens every chapter, from every writer here. Cancel whenever you like.</p>
          <form action="/api/read/join" method="post">
            <input type="hidden" name="to" value={to} />
            <button type="submit" className="button-ink">
              Become a member
            </button>
          </form>
        </>
      ) : (
        <>
          <p className="lede">
            ${MEMBERSHIP_USD} a month opens every chapter, from every writer here. Start with your email. It&rsquo;s also how members sign in.
          </p>
          <EmailForm edition={edition} to={to} button="Continue" />
        </>
      )}
    </aside>
  );
}
