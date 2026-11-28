import { displayGate, flightPhase, formatAirportTime, inboundWarningText, type FlightPhase, type FlightStatusView } from "../flight-status";

const phaseClass: Record<FlightPhase, string> = {
  on_time: "text-[light-dark(#15803d,#86efac)] bg-[light-dark(#f0fdf4,rgb(134_239_172/12%))]",
  delayed: "text-[light-dark(#b45309,#fcd34d)] bg-[light-dark(#fffbeb,rgb(252_211_77/12%))]",
  cancelled: "text-destructive bg-[light-dark(#fef2f2,rgb(238_155_150/12%))]",
  diverted: "text-destructive bg-[light-dark(#fef2f2,rgb(238_155_150/12%))]",
  departed: "text-[light-dark(#1d4ed8,#93c5fd)] bg-[light-dark(#eff6ff,rgb(147_197_253/12%))]",
  landed: "text-secondary-foreground bg-muted",
};

function terminalLabel(terminal: string | null) {
  const value = terminal?.trim();
  if (!value) return null;
  return /^\d+$/.test(value) ? `T${value}` : `Terminal ${value}`;
}

function joinParts(parts: (string | null | false)[]) {
  return parts.filter(Boolean).join(" · ");
}

/**
 * Live FlightAware status for a flight card. `detail` adds the hints and the
 * last-checked time shown in the card dialog.
 */
export function FlightStatusSummary({ status, detail = false }: { status: FlightStatusView | null | undefined; detail?: boolean }) {
  if (!status) return null;
  if (status.state === "pending") {
    return detail ? <p className="text-xs text-muted-foreground">Live status for {status.ident} (terminal, gate, delays) appears up to 2 days before departure.</p> : null;
  }
  if (status.state === "not_found" || !status.flight) {
    return <p className="text-xs text-muted-foreground">Couldn’t find flight {status.ident} on this day. Check the flight number{detail ? "; Kondo will keep looking until departure" : ""}.</p>;
  }

  const flight = status.flight;
  const { phase, label } = flightPhase(flight);
  const departure = formatAirportTime(flight.actualOut ?? flight.estimatedOut ?? flight.scheduledOut, flight.origin.timezone);
  const scheduledDeparture = formatAirportTime(flight.scheduledOut, flight.origin.timezone);
  const arrival = formatAirportTime(flight.actualIn ?? flight.estimatedIn ?? flight.scheduledIn, flight.destination.timezone);
  const scheduledArrival = formatAirportTime(flight.scheduledIn, flight.destination.timezone);
  const departureGate = displayGate(flight.gateOrigin);
  const arrivalGate = displayGate(flight.gateDestination);
  const inboundText = inboundWarningText(flight);
  const inbound = flight.inbound;
  const showArrival = detail || phase === "departed" || phase === "landed" || Boolean(arrivalGate || flight.baggageClaim);

  return (
    <div className="grid gap-0.5 text-xs text-muted-foreground" aria-label={`Flight ${flight.ident} status`}>
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <span className={`rounded px-1.5 py-px font-medium ${phaseClass[phase]}`}>{label}</span>
        <span>{flight.ident} · {flight.origin.code} → {flight.destination.code}</span>
      </p>
      <p>
        {departure && <>Dep {departure}{scheduledDeparture && scheduledDeparture !== departure && <> <s className="opacity-70">{scheduledDeparture}</s></>}</>}
        {(terminalLabel(flight.terminalOrigin) || departureGate) && <>{departure ? " · " : ""}{joinParts([terminalLabel(flight.terminalOrigin), departureGate && `Gate ${departureGate}`])}</>}
        {detail && !departureGate && phase !== "cancelled" && !flight.actualOut && <span className="opacity-70"> · gate not assigned yet</span>}
      </p>
      {inboundText && <p role="status" className="mt-0.5 rounded px-1.5 py-1 text-[light-dark(#b45309,#fcd34d)] bg-[light-dark(#fffbeb,rgb(252_211_77/12%))]">⚠ {inboundText}</p>}
      {detail && !inboundText && inbound && !flight.actualOut && !flight.cancelled && <p>
        Plane {inbound.actualIn ? `arrived from ${inbound.origin} at ${formatAirportTime(inbound.actualIn, flight.origin.timezone)}`
          : `${inbound.actualOut ? "flying in" : "coming"} from ${inbound.origin}, due ${formatAirportTime(inbound.estimatedIn, flight.origin.timezone)}`} · on time for this flight
      </p>}
      {showArrival && (arrival || arrivalGate || flight.baggageClaim) && <p>
        {arrival && <>Arr {arrival}{scheduledArrival && scheduledArrival !== arrival && <> <s className="opacity-70">{scheduledArrival}</s></>}</>}
        {(terminalLabel(flight.terminalDestination) || arrivalGate || flight.baggageClaim) && <>{arrival ? " · " : ""}{joinParts([
          terminalLabel(flight.terminalDestination), arrivalGate && `Gate ${arrivalGate}`, flight.baggageClaim && `Belt ${flight.baggageClaim}`,
        ])}</>}
      </p>}
      {detail && status.checkedAt && <p className="opacity-70">Updated {formatAirportTime(status.checkedAt, flight.origin.timezone)} {flight.origin.code} time · FlightAware</p>}
    </div>
  );
}
