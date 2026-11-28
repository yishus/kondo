const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatTripDates(start: string | null, end: string | null) {
  return start && end
    ? dateFormatter.formatRange(new Date(`${start}T00:00:00Z`), new Date(`${end}T00:00:00Z`))
    : "Dates not set";
}

export function isValidDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const parsedDate = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsedDate.getTime()) &&
    parsedDate.toISOString().slice(0, 10) === value
  );
}

/** Every calendar date from start to end, inclusive. Both must be valid dates. */
export function tripDateRange(start: string, end: string) {
  const dates: string[] = [];
  const day = new Date(`${start}T00:00:00Z`);
  for (let date = start; date <= end; date = day.toISOString().slice(0, 10)) {
    dates.push(date);
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return dates;
}

export type TripPeriod = "current" | "upcoming" | "past";

export function getTripPeriod(
  start: string | null,
  end: string | null,
  today: string,
): TripPeriod {
  if (!start || !end) return "upcoming";
  if (end < today) return "past";
  if (start > today) return "upcoming";
  return "current";
}
