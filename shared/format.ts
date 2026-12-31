/** Dates and times in the reader's own time zone, written the same way everywhere. */

export function formatDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function formatTime(value: string) {
  return new Date(value).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function formatDateTime(value: string) {
  const date = new Date(value);
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const day = date.toDateString() === today.toDateString() ? "Today"
    : date.toDateString() === tomorrow.toDateString() ? "Tomorrow"
      : date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return `${day}, ${formatTime(value)}`;
}

/** The value an <input type="datetime-local"> expects, in local time. */
export function toLocalInput(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function localTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** For use inside a sentence: "today at 3:00 pm", "on Fri, 2 Jan at 3:00 pm". */
export function formatWhen(value: string) {
  const [day, time] = [formatDateTime(value).replace(/, [^,]*$/, ""), formatTime(value)];
  return day === "Today" || day === "Tomorrow" ? `${day.toLowerCase()} at ${time}` : `on ${day} at ${time}`;
}
