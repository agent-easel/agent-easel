type State = "idle" | "working" | "finished" | "needs";
type Phase = "running" | "waiting" | "finished";

interface Frame {
  readonly letterPerBlock: string;
  readonly step: string;
  readonly phase: Phase;
  readonly changesRequested?: boolean;
  readonly hold: number;
}

const stateOfLetter: Record<string, State> = {
  ".": "idle",
  w: "working",
  f: "finished",
  n: "needs",
};

const untilDecision: readonly Frame[] = [
  { letterPerBlock: "w.....", step: "Implement change", phase: "running", hold: 1000 },
  { letterPerBlock: "fww...", step: "Code review", phase: "running", hold: 900 },
  { letterPerBlock: "ffw...", step: "Accessibility review", phase: "running", hold: 700 },
  { letterPerBlock: "fff...", step: "Review results", phase: "running", hold: 450 },
  { letterPerBlock: "ffff..", step: "Review results", phase: "running", hold: 350 },
  { letterPerBlock: "ffffn.", step: "Your decision", phase: "waiting", hold: 0 },
];
const afterApproval: readonly Frame[] = [
  { letterPerBlock: "fffff.", step: "Ready to merge", phase: "running", hold: 600 },
  { letterPerBlock: "ffffff", step: "Finished", phase: "finished", hold: 0 },
];
const afterChangeRequest: readonly Frame[] = [
  {
    letterPerBlock: "fffff.",
    step: "Changes requested",
    phase: "running",
    changesRequested: true,
    hold: 900,
  },
  ...untilDecision,
];

const badges: Record<Exclude<State, "idle">, { icon: string; label: string }> = {
  working: { icon: "#icon-working", label: "Working" },
  finished: { icon: "#icon-finished", label: "Finished" },
  needs: { icon: "#icon-needs-input", label: "Needs input" },
};

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function showBlock(block: HTMLElement, state: State, answer?: string) {
  block.dataset["state"] = state;
  const line = block.querySelector(".run-line");
  if (line) line.textContent = answer ?? block.dataset[state] ?? "Up next";
  if (state === "idle") return;
  const { icon, label } = badges[state];
  block.querySelector(".run-badge use")?.setAttribute("href", icon);
  const text = block.querySelector(".run-badge span");
  if (text) text.textContent = label;
}

export function startLiveRun(root: HTMLElement) {
  const blocks = [...root.querySelectorAll<HTMLElement>(".run-node")];
  const dots = [...root.querySelectorAll<HTMLElement>(".step-dot")];
  const wires = [...root.querySelectorAll<SVGElement>(".wire-lit")];
  const ask = root.querySelector<HTMLElement>(".run-ask");
  const step = root.querySelector("[data-current-step]");
  const announcement = root.querySelector("[role=status]");

  const show = (frame: Frame) => {
    const states = frame.letterPerBlock.split("").map((letter) => stateOfLetter[letter] ?? "idle");
    root.dataset["phase"] = frame.phase;
    states.forEach((state, index) => {
      const block = blocks[index];
      const sentBack = frame.changesRequested && block?.dataset["block"] === "decision";
      if (block) showBlock(block, state, sentBack ? "→ Request changes" : undefined);
      const dot = dots[index];
      if (dot) dot.dataset["state"] = state;
    });
    for (const wire of wires) {
      const from = blocks.findIndex((block) => block.dataset["block"] === wire.dataset["from"]);
      wire.toggleAttribute("data-lit", !frame.changesRequested && states[from] === "finished");
    }
    root.querySelector(".wire-loop")?.toggleAttribute("data-lit", frame.changesRequested === true);
    if (step) step.textContent = frame.step;
    ask?.classList.toggle("invisible", frame.phase === "running");
    if (frame.phase === "running") return;
    for (const button of root.querySelectorAll<HTMLButtonElement>(".run-ask button")) {
      button.hidden = button.dataset["in"] !== frame.phase;
    }
  };

  const play = async (frames: readonly Frame[]) => {
    for (const frame of calm.matches ? frames.slice(-1) : frames) {
      show(frame);
      await wait(frame.hold);
    }
  };

  const answer = async (frames: readonly Frame[], result: string) => {
    await play(frames);
    root
      .querySelector<HTMLElement>(".run-ask button:not([hidden])")
      ?.focus({ preventScroll: true });
    if (announcement) announcement.textContent = result;
  };
  const waiting = "The Run waits for your decision.";
  const answers: Record<string, () => Promise<void>> = {
    approve: () => answer(afterApproval, "The Run finished and sent a macOS notification."),
    changes: () => answer(afterChangeRequest, waiting),
    again: () => answer(untilDecision, waiting),
  };
  ask?.addEventListener("click", (event) => {
    const button = event.target instanceof Element && event.target.closest("button");
    if (button) void answers[button.dataset["answer"] ?? ""]?.();
  });

  if (calm.matches) return;
  show({ letterPerBlock: "......", step: "Starting", phase: "running", hold: 0 });
  const seen = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      void play(untilDecision);
    },
    { threshold: 0.3 },
  );
  seen.observe(root);
}
