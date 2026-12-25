import { Image } from "nitro-ui-renderer";
import finished from "../assets/icons/status-finished.svg";
import needsInput from "../assets/icons/status-needs-input.svg";
import problem from "../assets/icons/status-problem.svg";
import stopped from "../assets/icons/status-stopped.svg";
import waiting from "../assets/icons/status-waiting.svg";
import working from "../assets/icons/status-working.svg";
import { runState, type RunStateKind } from "../theme/tokens.ts";

const icons = {
  working,
  waiting,
  "needs-input": needsInput,
  problem,
  finished,
  stopped,
} satisfies Record<RunStateKind, unknown>;

export function StatusIcon({ kind, size }: { readonly kind: RunStateKind; readonly size: number }) {
  return (
    <Image
      image={icons[kind]}
      layout={{ width: size, height: size }}
      style={{ tintColor: runState(kind).color }}
    />
  );
}
