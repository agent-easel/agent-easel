export function clockTime(at: string) {
  return new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

export function dayAndTime(at: string) {
  const date = new Date(at);
  const today = new Date().toDateString() === date.toDateString();
  const day = today ? "today" : date.toLocaleDateString([], { day: "numeric", month: "short" });
  return `${day} ${clockTime(at)}`;
}
