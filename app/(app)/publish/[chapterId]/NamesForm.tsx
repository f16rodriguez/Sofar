"use client";

// Every name in the chapter, and what readers will see instead. A person has
// no "keep it" box: other people's names are always changed.

import { useActionState } from "react";
import { saveNamesAction, type NamesState } from "../actions";

export interface NameRow {
  original: string;
  kind: "person" | "self" | "other";
  note?: string;
  as: string;
  keep: boolean;
}

export default function NamesForm({ chapterId, rows }: { chapterId: string; rows: NameRow[] }) {
  const [state, action, pending] = useActionState<NamesState, FormData>(saveNamesAction, { problems: {}, typed: {} });
  const groups = [
    { title: "People in your book", rows: rows.map((r, i) => ({ ...r, i })).filter((r) => r.kind !== "other") },
    { title: "Everything else with a capital letter", rows: rows.map((r, i) => ({ ...r, i })).filter((r) => r.kind === "other") },
  ].filter((g) => g.rows.length > 0);

  return (
    <form action={action} className="form">
      <input type="hidden" name="chapter_id" value={chapterId} />
      {groups.map((g) => (
        <fieldset key={g.title} className="names">
          <legend className="label">{g.title}</legend>
          {g.title !== "People in your book" && (
            <p className="hint">If one of these is a person, change it. If it&rsquo;s a place or a company that would give someone away, change that too.</p>
          )}
          {g.rows.map((r) => {
            const wrong = state.problems[r.original];
            return (
              <div key={r.original} className="name-row">
                <input type="hidden" name={`name:${r.i}`} value={r.original} />
                <label className="name-label" htmlFor={`as-${r.i}`}>
                  {r.original}
                  {r.note && <span className="hint">{r.note}</span>}
                </label>
                <input
                  id={`as-${r.i}`}
                  name={`as:${r.i}`}
                  className={r.kind === "person" ? "input wide" : "input"}
                  maxLength={60}
                  placeholder={r.kind === "other" ? "Call it something else" : "Another name"}
                  defaultValue={state.typed[r.original] ?? r.as}
                  aria-invalid={wrong ? true : undefined}
                  aria-describedby={wrong ? `wrong-${r.i}` : undefined}
                  autoComplete="off"
                />
                {r.kind !== "person" && (
                  <label className="name-keep">
                    <input type="checkbox" name={`keep:${r.i}`} defaultChecked={r.keep} />
                    Keep
                  </label>
                )}
                {wrong && (
                  <p className="problem" id={`wrong-${r.i}`}>
                    {wrong}
                  </p>
                )}
              </div>
            );
          })}
        </fieldset>
      ))}
      <button type="submit" className="button-ink" disabled={pending}>
        {pending ? "Saving…" : "Show me what readers will see"}
      </button>
    </form>
  );
}
