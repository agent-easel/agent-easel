interface TimeFormats {
  readonly offset: number;
  readonly clock: Intl.DateTimeFormat;
  readonly day: Intl.DateTimeFormat;
}

let held: TimeFormats | undefined;

function formatsHere(): TimeFormats {
  const offset = new Date().getTimezoneOffset();
  if (held?.offset !== offset)
    held = {
      offset,
      clock: new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
      day: new Intl.DateTimeFormat([], { day: "numeric", month: "short" }),
    };
  return held;
}

export function clockTime(at: string) {
  return formatsHere().clock.format(new Date(at));
}

export function dayAndTime(at: string) {
  const date = new Date(at);
  const today = new Date().toDateString() === date.toDateString();
  return `${today ? "today" : formatsHere().day.format(date)} ${clockTime(at)}`;
}
