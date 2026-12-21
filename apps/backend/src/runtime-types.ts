import type {
  BlockExit,
  ConditionArrivalEvidence,
  ConditionSummary,
  JoinDetail,
  JoinSummary,
  FlowEnding,
  RunImageMimeType,
  RunResult,
  SubflowInvocation,
  SubflowInvocationPage,
} from "@agent-easel/contracts";
import type { CappedText } from "./run-read-text.ts";

type RuntimeRunText = string | CappedText;

type RuntimeSubflowPlacement = {
  readonly placementBlockId: string;
  readonly name: string;
  readonly parentInvocationId?: string;
  readonly total: number;
  readonly queued: number;
  readonly defaultInvocation:
    | (Pick<SubflowInvocation, "id" | "number" | "state"> & { readonly endingName?: string })
    | null;
};

type RuntimeImage = {
  readonly imageId: string;
  readonly ordinal: number;
  readonly name: string;
  readonly mimeType: RunImageMimeType;
  readonly sizeBytes: number;
};

/** Report protocol shapes shared by the runtime boundary and the Runner that consumes it. */
export interface RuntimeReport {
  readonly status: "working" | "finished";
  readonly exit?: string;
  readonly message?: string;
}
export type RuntimeReply = {
  readonly code: string;
  readonly runId?: string;
  readonly blockId?: string;
  readonly blockName?: string;
  readonly invocationId?: string | null;
  readonly invocationNumber?: number;
  readonly image?: RuntimeImage;
  /** Internal MCP image content; excluded from the JSON reply. */
  readonly data?: Uint8Array;
  readonly reportId?: string;
  readonly acceptedAt?: string;
  readonly state?: string;
  readonly allowedTransitions?: readonly string[];
  readonly next?: string;
  readonly allowedExits?: readonly string[];
  readonly visit?: number;
  readonly reason?: string;
  /** A Continuation's prompt, the task its worker answers. */
  readonly prompt?: string;
  /** An Agent block's captured Revisit instruction, on visits after the first when it is set. */
  readonly revisitInstruction?: string;
  /** How the Revisit instruction relates to the Agent's requirements; given with it. */
  readonly revisitRule?: string;
  readonly exits?: readonly (BlockExit & { readonly endings: readonly FlowEnding[] })[];
  readonly output?: {
    readonly messageRequired: boolean;
    readonly endings: readonly FlowEnding[];
  };
  readonly inputs?: {
    readonly input: string;
    readonly images: readonly RuntimeImage[];
    readonly results: readonly {
      readonly reportId: string;
      readonly blockId: string;
      readonly blockName: string;
      readonly exitName: string;
      readonly message: string | null;
      readonly threadLink: string | null;
    }[];
    readonly feedback: string | null;
  };
  readonly id?: string;
  readonly number?: number | null;
  readonly title?: string;
  readonly input?: RuntimeRunText;
  readonly startedAt?: string;
  readonly blocks?: readonly {
    readonly blockId: string;
    readonly name: string;
    readonly state: string;
    readonly result: RuntimeRunText | null;
  }[];
  readonly subflows?: readonly RuntimeSubflowPlacement[];
  readonly invocations?: SubflowInvocationPage["invocations"];
  /** The Run's constant-size Condition summaries, not their histories. */
  readonly conditions?: readonly ConditionSummary[];
  readonly joins?: readonly JoinSummary[];
  readonly join?: JoinDetail;
  readonly result?: (Omit<RunResult, "output"> & { readonly output: RuntimeRunText | null }) | null;
  /** One Condition evidence page: its arrivals, window high-water and next cursor. */
  readonly arrivals?: readonly ConditionArrivalEvidence[];
  readonly highWater?: number;
  readonly nextCursor?: string | null;
};

const NEXT: Record<RuntimeReport["status"], string> = {
  working:
    "AgentEasel shows this message on your Block and raises no missing-report Problem while it is your latest report. It stays current across later turns of this visit, including questions to the user and their replies, so do not report again for those. Report finished when the task is complete, or working again only to replace this message.",
  finished:
    "This is the Block's result. AgentEasel hands it off after this thread and its delegated work settle. A later finished report replaces it: before hand-off only the newest result is passed on; afterwards the same exit only updates the result, and a different exit also starts that exit's next Blocks. If you reopen the task, report working first.",
};

/** Replies that report success to the harness; every other code is a tool error. */
export const SUCCESS_CODES: readonly string[] = [
  "ACCEPTED",
  "RUN_ARCHIVED",
  "RUN_SETTLED",
  "RUN_SETTLING",
  "BLOCK",
  "RUN",
  "IMAGE",
  "CONDITION_ARRIVALS",
  "JOIN",
  "SUBFLOW_INVOCATIONS",
  "INVOCATION_CLOSED",
  "TITLE_APPLIED",
];

/** Every report for a Run the user settled manually succeeds and changes nothing. */
export const RUN_SETTLED: RuntimeReply = {
  code: "RUN_SETTLED",
  state: "settled",
  allowedTransitions: [],
  next: "The user settled this Run, so AgentEasel recorded nothing. Stop work on this Block and end the turn.",
};

/** Every report for a Run whose confirmed manual settlement is still in progress succeeds and
 * changes nothing; the Run is not Settled yet and its workers may still be stopping. */
export const RUN_SETTLING: RuntimeReply = {
  code: "RUN_SETTLING",
  state: "settling",
  allowedTransitions: [],
  next: "The user is settling this Run: AgentEasel accepts no new work for it and is stopping its workers, so AgentEasel recorded nothing. Stop work on this Block and end the turn.",
};

/** Every report for an archived Run succeeds and changes nothing. */
export const RUN_ARCHIVED: RuntimeReply = {
  code: "RUN_ARCHIVED",
  state: "archived",
  allowedTransitions: [],
  next: "This Run is archived, so AgentEasel recorded nothing. Stop work on this Block and end the turn.",
};

/** The reports a current visit accepts; the latest one is the Block's current report. */
export const OPEN_TRANSITIONS = ["working", "finished"] as const;

/** The acknowledgement the model can act on: current Block state, remaining transitions, and Factory's next step. */
export function acceptedTransition<T extends RuntimeReply>(
  reply: T,
  status: RuntimeReport["status"],
  state: string,
): T & Pick<RuntimeReply, "state" | "allowedTransitions" | "next"> {
  return {
    ...reply,
    state,
    allowedTransitions: OPEN_TRANSITIONS,
    next: NEXT[status],
  };
}
