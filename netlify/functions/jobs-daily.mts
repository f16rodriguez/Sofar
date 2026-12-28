// Daily jobs (SPEC §3.9, §3.10; M6): audio past sixty days, pending account
// deletions, and reader addresses nobody confirmed. Scheduled by Netlify; the same functions run by hand through
// scripts/jobs.ts. 05:00 UTC — after midnight in the Americas, before the
// morning in Europe.

import type { Config } from "@netlify/functions";
import { serviceClient } from "../../lib/supabase";
import { runAudioRetention, runAccountDeletions } from "../../lib/jobs";
import { forgetUnconfirmed } from "../../lib/edition/readers";
import { publishingOpen } from "../../lib/edition/publish";
import { log } from "../../lib/log";

export default async () => {
  const db = serviceClient();
  const retention = await runAudioRetention(db);
  const deletions = await runAccountDeletions(db);
  const unconfirmed = publishingOpen() ? await forgetUnconfirmed(db) : 0;
  log.info("jobs.daily", { retention, deletions, unconfirmed });
  return new Response(JSON.stringify({ retention, deletions, unconfirmed }), {
    headers: { "content-type": "application/json" },
  });
};

export const config: Config = {
  schedule: "0 5 * * *",
};
