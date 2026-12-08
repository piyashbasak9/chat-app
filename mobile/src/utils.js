export function timeOfDay(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// "12:30" today, "Yesterday", or "12/03" for older.
export function chatTime(iso) {
  const d = new Date(iso);
  const now = new Date();
  const days = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 86400000);
  if (days <= 0) return timeOfDay(iso);
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString([], { day: "2-digit", month: "2-digit" });
}

export function lastSeenText(isOnline, iso) {
  if (isOnline) return "online";
  if (!iso) return "offline";
  return `last seen ${chatTime(iso)}`;
}

export function getErrorMessage(e) {
  return e?.message || "Something went wrong.";
}
