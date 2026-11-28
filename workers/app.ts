import { createRequestHandler } from "react-router";

import { getDb } from "../app/db.server";
import { runFlightStatusJob } from "../app/flight-status.server";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  async fetch(request) {
    return requestHandler(request);
  },
  // Cron Trigger (see "triggers" in wrangler.jsonc): refresh tracked flights.
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runFlightStatusJob(getDb(env.DB)));
  },
} satisfies ExportedHandler<Env>;
