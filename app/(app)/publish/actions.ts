"use server";

// The writer's side of the public edition. Every action checks again who is
// asking: a hidden page is not a lock.

import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { serviceClient } from "@/lib/supabase";
import {
  editionOf,
  isPublisher,
  publishChapter,
  saveEdition,
  saveNames,
  setEditionStatus,
  takeDown,
  type Edition,
} from "@/lib/edition/publish";

async function publisher() {
  const user = await requireUser();
  if (!isPublisher(user.email)) notFound();
  return { user, db: serviceClient() };
}

async function withEdition() {
  const { user, db } = await publisher();
  const edition = await editionOf(db, user.id);
  if (!edition) redirect("/publish");
  return { db, edition: edition as Edition };
}

export async function saveEditionAction(formData: FormData) {
  const { user, db } = await publisher();
  const result = await saveEdition(db, user.id, {
    penName: String(formData.get("pen_name") ?? ""),
    line: String(formData.get("line") ?? ""),
    slug: String(formData.get("slug") ?? ""),
  });
  redirect(result.ok ? "/publish?saved=1" : `/publish?problem=${result.reason}`);
}

export async function setStatusAction(formData: FormData) {
  const { db, edition } = await withEdition();
  await setEditionStatus(db, edition.user_id, formData.get("status") === "open" ? "open" : "closed");
  redirect("/publish");
}

export async function takeDownAction(formData: FormData) {
  const { db, edition } = await withEdition();
  await takeDown(db, edition, String(formData.get("chapter_id") ?? ""));
  redirect("/publish?down=1");
}

export interface NamesState {
  /** By name: what is wrong, and what was typed, so nothing has to be typed twice. */
  problems: Record<string, string>;
  typed: Record<string, string>;
}

/** Problems come back in the response, never in a URL: they carry people's names. */
export async function saveNamesAction(_: NamesState, formData: FormData): Promise<NamesState> {
  const { db, edition } = await withEdition();
  const chapterId = String(formData.get("chapter_id") ?? "");
  const choices = new Map<string, { keep: boolean; as: string }>();
  for (let i = 0; formData.has(`name:${i}`); i++) {
    choices.set(String(formData.get(`name:${i}`)), {
      keep: formData.get(`keep:${i}`) === "on",
      as: String(formData.get(`as:${i}`) ?? ""),
    });
  }
  const problems = await saveNames(db, edition, chapterId, choices);
  if (problems.size === 0) redirect(`/publish/${chapterId}#text`);
  return {
    problems: Object.fromEntries(problems),
    typed: Object.fromEntries([...problems.keys()].map((n) => [n, choices.get(n)?.as ?? ""])),
  };
}

export async function publishAction(formData: FormData) {
  const { db, edition } = await withEdition();
  const chapterId = String(formData.get("chapter_id") ?? "");
  if (formData.get("read") !== "on") redirect(`/publish/${chapterId}?problem=read#text`);
  const result = await publishChapter(db, edition, chapterId, String(formData.get("fingerprint") ?? ""));
  if (result.ok) redirect(result.again ? "/publish?up=again" : "/publish?up=1");
  redirect(result.reason === "not found" ? "/publish" : `/publish/${chapterId}?problem=${result.reason}#text`);
}
