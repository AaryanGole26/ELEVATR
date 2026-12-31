/** Builds the .ics file for a booked interview (RFC 5545). */

function stamp(date: Date) {
  return date.toISOString().replace(/[-:]|\.\d{3}/g, "");
}

function escapeText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Lines longer than 75 bytes must be folded, or strict clients reject the file. */
function fold(line: string) {
  const parts: string[] = [];
  let current = "";
  for (const char of line) {
    if (Buffer.byteLength(current + char) > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = "";
    }
    current += char;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

export function interviewIcs(params: {
  interviewId: string;
  title: string;
  startsAt: string;
  minutes: number;
  link: string;
  cancelled?: boolean;
  now?: Date;
}) {
  const start = new Date(params.startsAt);
  const now = params.now ?? new Date();
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ELEVATR//Interviews//EN",
    `METHOD:${params.cancelled ? "CANCEL" : "PUBLISH"}`,
    "BEGIN:VEVENT",
    // The UID stays the same when a slot moves, so calendars update the event instead of adding one.
    `UID:${params.interviewId}@elevatr`,
    `SEQUENCE:${Math.floor(now.getTime() / 1000)}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(new Date(start.getTime() + params.minutes * 60_000))}`,
    `SUMMARY:${escapeText(`Interview for ${params.title}`)}`,
    `DESCRIPTION:${escapeText(`Join here: ${params.link}\nThe room opens 10 minutes early for a camera and microphone check.`)}`,
    `URL:${params.link}`,
    `STATUS:${params.cancelled ? "CANCELLED" : "CONFIRMED"}`,
    ...(params.cancelled ? [] : ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Interview soon", "TRIGGER:-PT15M", "END:VALARM"]),
    "END:VEVENT",
    "END:VCALENDAR"
  ].map(fold).join("\r\n") + "\r\n";
}
