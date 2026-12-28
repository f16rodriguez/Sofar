// New chapters to the people who follow (lib/edition/mail.ts). Every ten
// minutes, a hundred emails at most; what is left waits for the next run.
//
// Does nothing until someone may publish and email is set up. It writes to
// people who asked to be written to, and costs no model time.

import type { Config } from "@netlify/functions";
import { serviceClient } from "../../lib/supabase";
import { notifyFollowers } from "../../lib/edition/mail";
import { publishingOpen } from "../../lib/edition/publish";

export default async () => {
  if (!publishingOpen()) return Response.json({ skipped: "SOFAR_PUBLISHERS is not set" });
  return Response.json(await notifyFollowers(serviceClient()));
};

export const config: Config = {
  schedule: "*/10 * * * *",
};
