import type { Route } from "./+types/trip-agent";
import { TripPage } from "./trip";

// Shares the board loader and actions so suggested cards open in the same card editor.
export { loader, action } from "./trip";
export { shouldRevalidateTripChat as shouldRevalidate } from "../trip-chat";

export function meta() { return [{ title: "Agent · Kondo" }]; }

export default function TripAgentPage({ loaderData, params }: Route.ComponentProps) {
  return <TripPage loaderData={loaderData} view="agent" sessionId={params.sessionId} />;
}
