// Changing names before anything is public (landing and privacy pages: "the
// names of other people in your life are changed first").
//
// No model decides this. Every capitalised name in the chapter is listed, the
// writer settles each one, and the text cannot be published while any is
// unsettled. Three kinds, with different rules:
//
//   person  someone in the memory layer. Must be changed; there is no "keep".
//   self    the writer. Changed when the name they publish under is different.
//   other   anything else with a capital: a town, an employer, or a person
//           the memory layer missed. The writer says which, and may keep it.
//
// Over-listing costs the writer a tick. Under-listing puts a real person's
// name on a public page. Where the two conflict, this lists too much.
//
// Replacements come from the writer. The app never suggests a name: an
// invented one that slipped back into the private book would be undetectable
// (interview findings, Finding 5).

export type NameKind = "person" | "self" | "other";

export interface FoundName {
  kind: NameKind;
  /** The key the decision is stored under. For a person, their label. */
  original: string;
  /** Every form of it to look for in the text. */
  forms: string[];
  /** For the writer's eyes: who this is. */
  note?: string;
  /** A place they already told the book about — safe to offer as "keep". */
  known?: boolean;
}

/** null = keep as written. Absent = not decided. */
export type Decisions = Map<string, string | null>;

export interface NamedPerson {
  label: string;
  relationship: string | null;
}

const WORD = /[\p{L}\p{M}][\p{L}\p{M}\p{Nd}'’-]*/gu;
const CAPITAL = /^\p{Lu}/u;
const JOINS = new Set(["of", "de", "del", "la", "van", "von"]);

const words = (list: string) => new Set(list.trim().split(/\s+/));

/** Always written with a capital, and never a name that needs changing. */
const ALWAYS_CAPITAL = words(`
  i i'm i'd i'll i've monday tuesday wednesday thursday friday saturday sunday january february march july september
  october november december christmas easter thanksgiving god
`);

/** Capitalised because they open a sentence. Mid-sentence, "Will" is a man. */
const ORDINARY = words(`
  a an the this that these those there here it it's its he he's he'd he'll she she's she'd
  she'll they they're they'd they'll we we're we'd we'll you you're you'd you'll his her their my our your mine hers
  him them us me who whose what what's when where which why how whatever whenever wherever whoever
  and but or nor so yet for if then than as at by in into on onto of off to from with without within over under up
  down out about above across after against along among around before behind below beneath beside besides between
  beyond despite during except inside like near outside past since through throughout toward towards until upon while
  though although because unless whether once twice even still just only also too again already almost always never
  ever often sometimes usually maybe perhaps not no none nothing nobody nowhere neither either both each every
  everyone everybody everything everywhere some someone somebody something somewhere any anyone anybody anything all
  another other others most more much many few less least several enough such same own one two three four five six
  seven eight nine ten eleven twelve first second third last next later earlier now today tonight tomorrow yesterday
  morning night day days week weeks month months year years was were is are be been being am do does did done don't
  didn't doesn't has have had hadn't haven't can can't could couldn't will won't would wouldn't should shouldn't may
  might must let let's go come get got give take make keep tell say said ask stop wait look yes no okay ok oh well
  finally suddenly really slowly quickly eventually recently probably actually
`);

/** Titles and kinship words inside a label are not the name itself. */
const TITLES = words(`
  mr mrs ms miss dr prof professor coach pastor father mother sister brother rev reverend aunt auntie uncle cousin
  grandma grandpa grandmother grandfather nana papa abuela abuelo tia tio mom dad mama the his her their my our a an
  friend friends boss wife husband partner son daughter neighbor neighbour old
`);

const bare = (w: string) => w.replace(/['’]s$/iu, "").replace(/['’-]+$/u, "");
const lower = (w: string) => bare(w).toLowerCase().replace(/’/g, "'");
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function matcher(forms: string[]): RegExp | null {
  // Longest first, so "Rachel Gomez" is taken whole before "Rachel".
  const all = [...new Set(forms.flatMap((f) => [f, f.toUpperCase()]))].filter(Boolean).sort((a, b) => b.length - a.length);
  if (all.length === 0) return null;
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{Nd}])(?:${all.map(escapeRe).join("|")})(?![\\p{L}\\p{M}\\p{Nd}])`, "gu");
}

/** The forms a label can take in prose: "Rachel Gomez", "Rachel", "Gomez". */
export function nameForms(label: string): string[] {
  const parts = (label.match(WORD) ?? []).map(bare).filter((w) => CAPITAL.test(w) && !TITLES.has(lower(w)));
  if (parts.length === 0) return [];
  return [...new Set([parts.join(" "), ...parts])];
}

/**
 * Runs of capitalised words. In a title every word may be capitalised, so
 * there an ordinary word, or one the chapter uses in lower case, ends a run
 * wherever it sits; in prose that is only true of a word opening a sentence.
 */
function capitalRuns(text: string, opts: { title: boolean; lowercased: Set<string> }): string[][] {
  const found = [...text.matchAll(WORD)].map((m) => ({ raw: m[0], word: bare(m[0]), at: m.index }));
  const opensSentence = (at: number) => {
    const before = text.slice(0, at).replace(/[^\S\n]+$/u, "");
    return before === "" || /[.!?…:\n"“”‘(*_#]$/u.test(before);
  };
  const counts = (w: (typeof found)[number]) => {
    const l = lower(w.word);
    // "Mrs" and "Aunt" say who someone is to you; the name beside them is what identifies them.
    if (!CAPITAL.test(w.word) || ALWAYS_CAPITAL.has(l) || TITLES.has(l)) return false;
    if (!opts.title && !opensSentence(w.at)) return true;
    return !ORDINARY.has(l) && !opts.lowercased.has(l);
  };
  const adjacent = (a: (typeof found)[number], b: (typeof found)[number] | undefined) =>
    // A possessive ends the name: "Rachel's Akron" is two things.
    Boolean(b) && a.raw === a.word && text.slice(a.at + a.raw.length, b!.at) === " ";

  const runs: string[][] = [];
  for (let i = 0; i < found.length; i++) {
    if (!counts(found[i])) continue;
    const run = [found[i].word];
    while (adjacent(found[i], found[i + 1])) {
      if (counts(found[i + 1])) {
        run.push(found[++i].word);
      } else if (JOINS.has(found[i + 1].word) && adjacent(found[i + 1], found[i + 2]) && counts(found[i + 2])) {
        run.push(found[i + 1].word, found[i + 2].word);
        i += 2;
      } else break;
    }
    runs.push(run);
  }
  return runs;
}

/** Everything in this chapter the writer has to settle, people first. */
export function findNames(
  chapter: { title: string; body: string },
  opts: { people: NamedPerson[]; bookName: string | null; penName: string; places: string[] },
): FoundName[] {
  const text = `${chapter.title}\n\n${chapter.body}`;
  const out: FoundName[] = [];
  const claimed = new Set<string>();
  const claim = (forms: string[]) => forms.forEach((f) => claimed.add(f).add(f.toUpperCase()));

  const selfForms = opts.bookName ? nameForms(opts.bookName) : [];
  const penForms = new Set(nameForms(opts.penName).map((f) => f.toLowerCase()));

  for (const p of opts.people) {
    const forms = nameForms(p.label);
    if (forms.length === 0) continue;
    // Claimed whether or not it appears, so a surname shared with the writer
    // is never quietly treated as only the writer's.
    if (!matcher(forms)?.test(text)) continue;
    claim(forms);
    if (!out.some((n) => n.original === p.label)) {
      out.push({ kind: "person", original: p.label, forms, note: p.relationship ?? undefined });
    }
  }

  const ownForms = selfForms.filter((f) => !claimed.has(f));
  if (ownForms.length && matcher(ownForms)?.test(text)) {
    claim(ownForms);
    const showing = ownForms.filter((f) => !penForms.has(f.toLowerCase()) && matcher([f])?.test(text));
    if (showing.length) out.push({ kind: "self", original: opts.bookName as string, forms: ownForms, note: "you" });
  }

  const known = new Set(opts.places.map((p) => p.trim().toLowerCase()).filter(Boolean));
  const others = new Map<string, FoundName>();
  const lowercased = new Set(
    [...chapter.body.matchAll(WORD)].map((m) => bare(m[0])).filter((w) => !CAPITAL.test(w)).map(lower),
  );
  const runs = [
    ...capitalRuns(chapter.title, { title: true, lowercased }),
    ...capitalRuns(chapter.body, { title: false, lowercased }),
  ];
  for (const run of runs) {
    // What is left of a run once known names are taken out of it: from
    // "Rachel Gomez" with only "Rachel" on file, "Gomez" still needs settling.
    let piece: string[] = [];
    const flush = () => {
      while (piece.length && JOINS.has(piece[0])) piece = piece.slice(1);
      while (piece.length && JOINS.has(piece[piece.length - 1])) piece = piece.slice(0, -1);
      const name = piece.join(" ");
      if (name && !others.has(name)) {
        others.set(name, { kind: "other", original: name, forms: [name], known: known.has(name.toLowerCase()) });
      }
      piece = [];
    };
    for (const w of run) {
      if (claimed.has(w)) flush();
      else piece.push(w);
    }
    flush();
  }
  return [...out, ...others.values()];
}

/** The names still waiting on the writer. */
export function undecided(found: FoundName[], decisions: Decisions): FoundName[] {
  return found.filter((n) => {
    if (!decisions.has(n.original)) return true;
    // A person is never kept, whatever is stored.
    return n.kind === "person" && !decisions.get(n.original);
  });
}

/** One pass over the text, so a replacement is never itself replaced. */
export function applyNames(text: string, found: FoundName[], decisions: Decisions): string {
  const to = new Map<string, string>();
  // Others first, people last: where both claim a form, the person wins.
  for (const n of [...found].reverse()) {
    const as = decisions.get(n.original);
    if (!as) continue;
    for (const f of n.forms) {
      to.set(f, as);
      to.set(f.toUpperCase(), as);
    }
  }
  const re = matcher([...to.keys()]);
  return re ? text.replace(re, (m) => to.get(m) ?? m) : text;
}

/** Real names of other people still readable in a text. Must be empty to publish. */
export function leaks(text: string, people: NamedPerson[]): string[] {
  return people
    .map((p) => ({ label: p.label, re: matcher(nameForms(p.label)) }))
    .filter(({ re }) => re?.test(text))
    .map(({ label }) => label);
}

/** Why this replacement cannot be used, or null when it can. */
export function replacementProblem(replacement: string, people: NamedPerson[]): string | null {
  const as = replacement.trim();
  if (!as) return "Give them another name.";
  if (as.length > 60) return "That's too long for a name.";
  if (/[\n<>]/.test(as)) return "Use letters only.";
  if (leaks(as, people).length > 0) return "That's the real name of someone in your book. Pick a different one.";
  return null;
}
