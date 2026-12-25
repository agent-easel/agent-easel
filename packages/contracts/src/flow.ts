import { operation } from "./operation.ts";
import type { DefinitionExport, PortableFlowDocument } from "./portable-document.ts";
import type { ValidationIssue } from "./result.ts";

/** Flows: the graphs of Blocks that Runs execute. */
/** A named result a Block finishes with. Wires leave by `id`, so renaming keeps them. */
export interface BlockExit {
  readonly id: string;
  readonly name: string;
  /** Empty when the exit has no description. */
  readonly description: string;
  /** Finishing on this exit needs a non-empty message. */
  readonly messageRequired: boolean;
}

export interface CreateFlowInput {
  readonly name: string;
  readonly graph?: FlowGraphInput;
  readonly workspace?: FlowWorkspace;
  /** The owning Project's Factory id, or null (the default when omitted) for a global Flow. */
  readonly projectId?: string | null;
}

interface BlockBase {
  readonly id: string;
  readonly name: string;
  readonly position: { readonly x: number; readonly y: number };
}
/** The units a Wait duration is entered in. */
export type WaitUnit = "minutes" | "hours" | "days";
/** A fixed relative delay of any finite amount; readiness requires 1 minute to 7 days inclusive
 * after converting the unit, so 1.5 hours is ready. */
export interface WaitDuration {
  readonly amount: number;
  readonly unit: WaitUnit;
}
/** The largest arrival number a Condition rule may name: the largest exactly representable
 * integer, so a saved threshold is never rounded. */
export const CONDITION_ARRIVAL_MAX = Number.MAX_SAFE_INTEGER;
/** The fixed id of a Condition's last output, selected when no rule matches. */
export const CONDITION_OTHERWISE_ID = "otherwise";
export const CONDITION_CHECK_LIMIT = 20;
export const CONDITION_PHRASE_LIMIT = 50;
export const CONDITION_PHRASE_LENGTH_LIMIT = 200;
export type ConditionCheck =
  | {
      readonly kind: "arrival";
      readonly operator: "at-least" | "at-most";
      readonly number: number | null;
    }
  | {
      readonly kind: "message";
      readonly operator: "contains-any" | "contains-none";
      readonly phrases: readonly string[];
    }
  | { readonly kind: "message"; readonly operator: "empty" | "not-empty" }
  | {
      readonly kind: "source";
      readonly operator: "is" | "is-not";
      readonly blockId: string | null;
      readonly exitId: string | null;
    }
  | {
      readonly kind: "flow-input";
      readonly operator: "contains-any" | "contains-none";
      readonly phrases: readonly string[];
    };
export interface ConditionRule {
  readonly id: string;
  /** Stored trimmed; blank only in a draft, where readiness reports it. */
  readonly name: string;
  readonly match: "all" | "any";
  readonly checks: readonly ConditionCheck[];
}
export type AgentRevisitContext = "keep" | "fresh";
export type FlowBlock = BlockBase &
  (
    | {
        readonly kind: "agent";
        readonly agentId: string | null;
        /** Inherited Agent exit IDs hidden in this Flow; IDs the Agent no longer has are ignored. */
        readonly hiddenExitIds: readonly string[];
        /** Exits only this Flow adds to the block. */
        readonly localExits: readonly BlockExit[];
        /** Sent on every visit to this block after the first; stored trimmed, empty when unset. */
        readonly revisitInstruction: string;
        readonly revisitContext: AgentRevisitContext;
      }
    | { readonly kind: "human" }
    | { readonly kind: "wait"; readonly duration: WaitDuration | null }
    | {
        readonly kind: "continuation";
        /** Stored trimmed; empty only in a draft, where readiness reports it. */
        readonly prompt: string;
      }
    | {
        readonly kind: "condition";
        readonly rules: readonly ConditionRule[];
        /** Always present and always last; it cannot be renamed, removed or reordered. */
        readonly otherwise: { readonly id: typeof CONDITION_OTHERWISE_ID };
      }
    | {
        readonly kind: "subflow";
        readonly flowId: string | null;
      }
    | { readonly kind: "join" }
    | {
        readonly kind: "notification";
        readonly message: string;
      }
  );
export interface FlowConnection {
  readonly sourceBlockId: string;
  readonly exitId: string;
  readonly targetBlockId: string;
  readonly targetEndingId?: string;
}
export type EndingOutput = "none" | "optional" | "required";
export interface FlowEnding {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly output: EndingOutput;
  readonly outputDescription: string;
}
export const FINISH_BLOCK_ID = "finish";
export interface FlowFinishBlock {
  readonly position: { readonly x: number; readonly y: number };
  readonly endings: readonly FlowEnding[];
}
/** The single, always-present source of a Flow; its targets start a Run in parallel. */
export interface FlowInputBlock {
  readonly position: { readonly x: number; readonly y: number };
  readonly targetBlockIds: readonly string[];
}
export interface FlowGraph {
  readonly blocks: readonly FlowBlock[];
  readonly connections: readonly FlowConnection[];
  readonly flowInput: FlowInputBlock;
  readonly finish?: FlowFinishBlock;
}
type OptionalPosition<B extends { readonly position: FlowBlock["position"] }> = B extends unknown
  ? Omit<B, "position"> & { readonly position?: B["position"] }
  : never;
/** An omitted Revisit instruction saves empty. */
type OptionalRevisitInstruction<B> = B extends { readonly kind: "agent" }
  ? Omit<B, "revisitInstruction" | "revisitContext"> & {
      readonly revisitInstruction?: string;
      readonly revisitContext?: AgentRevisitContext;
    }
  : B;
export type FlowBlockInput = OptionalRevisitInstruction<OptionalPosition<FlowBlock>>;
/** Save/create input only: if any position is omitted, the server arranges the whole graph. */
export interface FlowGraphInput {
  readonly blocks: readonly FlowBlockInput[];
  readonly connections: readonly FlowConnection[];
  readonly flowInput: OptionalPosition<FlowInputBlock>;
  readonly finish?: OptionalPosition<FlowFinishBlock>;
}
/** Where a new worktree starts: the Project repository's default branch or a named Git ref. */
export type FlowWorkspaceBase =
  | { readonly kind: "default" }
  | { readonly kind: "ref"; readonly ref: string };
/** The workspace every worker of a Run shares; saved on the Flow, outside its graph. */
export type FlowWorkspace =
  | { readonly mode: "checkout" }
  | { readonly mode: "worktree"; readonly base: FlowWorkspaceBase };
/** A save never changes the owning Project. */
export interface UpdateFlowInput {
  readonly name: string;
  readonly expectedRevision: number;
  /** The owning Project the client last saw; a save after Change owner moved it is refused. */
  readonly expectedProjectId: string | null;
  readonly graph: FlowGraphInput;
  /** Protocol 1–3 clients cannot see it and omit it; such a save keeps the saved setting. */
  readonly workspace?: FlowWorkspace;
}

export const SUBFLOW_CAPTURE_BYTES_LIMIT = 67_108_864;
export const SUBFLOW_EXPANDED_BLOCKS_LIMIT = 2_000;
export const SUBFLOW_EXPANDED_CONNECTIONS_LIMIT = 10_000;
export const READINESS_FINDINGS_PER_CODE = 20;

export interface PlacementSegment {
  readonly flowId: string;
  readonly blockId: string;
}

export interface NestedFindingLocation {
  readonly placements: readonly PlacementSegment[];
  readonly flowId: string;
  readonly revision: number;
  readonly path: string;
}

export type SubflowBudgetClass = "flow" | "agent";

export interface SubflowBudgetContributor {
  readonly kind: SubflowBudgetClass;
  readonly id: string;
  readonly revision: number;
  readonly name: string;
  readonly amount: string;
  readonly multiplicity: string;
  readonly path: readonly PlacementSegment[];
  readonly pathText: string;
}

export interface SubflowBudgetSubtotals {
  readonly root: string;
  readonly direct: string;
  readonly deeper: string;
}

export interface SubflowBudgetEvidence {
  readonly measure: "captureBytes" | "expandedBlocks" | "expandedConnections";
  readonly total: string;
  readonly limit: string;
  readonly unique: { readonly flows: number; readonly agents: number };
  readonly subtotals: Readonly<Partial<Record<SubflowBudgetClass, SubflowBudgetSubtotals>>>;
  readonly contributors: readonly {
    readonly kind: SubflowBudgetClass;
    readonly ranked: readonly SubflowBudgetContributor[];
    readonly omitted: number;
  }[];
}

export interface ReadinessIssue extends ValidationIssue {
  readonly nested?: NestedFindingLocation;
  readonly budget?: SubflowBudgetEvidence;
}

export interface FlowClosureDefinition {
  readonly kind: "flow" | "agent";
  readonly id: string;
  readonly revision: number;
  readonly projectId: string | null;
}

export interface FlowClosure {
  readonly stamp: string;
  readonly definitions: readonly FlowClosureDefinition[];
  readonly missing: readonly { readonly kind: "flow" | "agent"; readonly id: string }[];
}

export interface FlowReadiness {
  readonly ready: boolean;
  readonly issues: readonly ReadinessIssue[];
  readonly closure?: FlowClosure;
  readonly omitted?: readonly { readonly code: string; readonly count: number }[];
  readonly cursor?: string;
}

export interface ListFlowFindingsInput {
  readonly cursor: string;
  readonly draft?: UpdateFlowInput;
}

export interface FlowFindingsPage {
  readonly issues: readonly ReadinessIssue[];
  readonly cursor?: string;
}

/**
 * The saved revision and owning Project of each Agent a graph places, by Agent id; null for one
 * that does not exist. An owner change appends no revision, so both decide readiness.
 */
export type FlowAgentRevisions = Readonly<
  Record<string, { readonly revision: number; readonly projectId: string | null } | null>
>;

/** Readiness of submitted Flow content and the saved Agents it was resolved against. */
export interface FlowValidation extends FlowReadiness {
  readonly agentRevisions: FlowAgentRevisions;
}

export interface FlowDraft {
  readonly id: string;
  /**
   * The owning Project's Factory id, or null for a global Flow. It belongs to the Flow identity,
   * not to its revisions, so a Run's captured Flow carries none.
   */
  readonly projectId: string | null;
  readonly name: string;
  readonly revision: number;
  readonly graph: FlowGraph;
  readonly workspace: FlowWorkspace;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly readiness: FlowReadiness;
}

/**
 * Change owner of a Flow or Agent: moves it to `projectId` (null for global) only while its
 * owning Project is still `expectedProjectId`. It appends no revision and changes nothing else.
 */
export interface ChangeOwnerInput {
  readonly expectedProjectId: string | null;
  readonly projectId: string | null;
}

/** What Flow Duplicate does with one Agent the source Flow places. */
export type FlowDuplicateChoice =
  /** The copy places the same Agent. */
  | "keep"
  /** The copy places a new Agent created in the target from this Agent's latest saved revision. */
  | "copy";

/** One distinct Agent the source Flow places, as a Flow Duplicate plan lists it. */
export interface FlowDuplicatePlanAgent {
  readonly agentId: string;
  readonly name: string;
  /** The Agent's owning Project, or null for a global Agent. */
  readonly projectId: string | null;
  readonly revision: number;
  /** The default: keep for an Agent the target may place, copy for one it may not. */
  readonly choice: FlowDuplicateChoice;
  /**
   * Only a global Agent may switch between keep and copy. A Project Agent the target may not place
   * is always copied, and an Agent of the target Project itself is always kept.
   */
  readonly changeable: boolean;
}

export interface FlowDuplicatePlanFlow {
  readonly flowId: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly revision: number;
}

export interface FlowDuplicatePlan {
  readonly flowId: string;
  /** The source revision the plan copies; Duplicate names it as `expectedRevision`. */
  readonly revision: number;
  /** The resolved target: a Factory Project id or null for Global. */
  readonly projectId: string | null;
  /** The new Flow's default name. */
  readonly name: string;
  readonly flows: readonly FlowDuplicatePlanFlow[];
  readonly agents: readonly FlowDuplicatePlanAgent[];
}

export interface PreviewFlowDuplicateInput {
  /** The target: a Factory Project id or null for Global; omitted, the source's owning Project. */
  readonly projectId?: string | null;
}

/** One planned Agent as the plan listed it, with the chosen treatment. */
export type FlowDuplicateAgentChoice = Pick<
  FlowDuplicatePlanAgent,
  "agentId" | "revision" | "projectId" | "choice"
>;

export interface DuplicateFlowInput {
  /** The new Flow's name; omitted, the plan's default name. */
  readonly name?: string;
  /**
   * The plan's resolved target, sent back explicitly: a Factory Project id available for new Runs,
   * or null for Global.
   */
  readonly projectId: string | null;
  /** The source revision the plan was prepared from. */
  readonly expectedRevision: number;
  /** Every planned Agent with its choice; a plan whose Flow or Agents changed since is refused. */
  readonly agents: readonly FlowDuplicateAgentChoice[];
  readonly flows?: readonly Pick<FlowDuplicatePlanFlow, "flowId" | "revision" | "projectId">[];
}

export interface FlowDuplicate {
  readonly flow: FlowDraft;
  readonly copies: readonly { readonly sourceAgentId: string; readonly agentId: string }[];
  readonly flowCopies: readonly { readonly sourceFlowId: string; readonly flowId: string }[];
}

/** The Flow operations the Factory facade implements. */
export const flowOperations = {
  listFlows: operation<never, readonly FlowDraft[]>()({ method: "GET", path: "/api/flows" }),
  createFlow: operation<CreateFlowInput, FlowDraft>()({
    method: "POST",
    path: "/api/flows",
    body: "json",
  }),
  /** Readiness of unsaved content for this Flow, placed under its owning Project. */
  validateFlow: operation<UpdateFlowInput, FlowValidation>()({
    method: "POST",
    path: "/api/flows/:id/validate",
    body: "json",
  }),
  getFlow: operation<never, FlowDraft>()({ method: "GET", path: "/api/flows/:id" }),
  listFlowFindings: operation<ListFlowFindingsInput, FlowFindingsPage>()({
    method: "POST",
    path: "/api/flows/:id/findings",
    body: "json",
  }),
  removeFlow: operation()({ method: "DELETE", path: "/api/flows/:id" }),
  updateFlow: operation<UpdateFlowInput, FlowDraft>()({
    method: "PUT",
    path: "/api/flows/:id",
    body: "json",
  }),
  changeFlowOwner: operation<ChangeOwnerInput, FlowDraft>()({
    method: "PUT",
    path: "/api/flows/:id/owner",
    body: "json",
  }),
  /** The Flow Duplicate plan for a target, writing nothing. */
  previewFlowDuplicate: operation<PreviewFlowDuplicateInput, FlowDuplicatePlan>()({
    method: "POST",
    path: "/api/flows/:id/duplicate/preview",
    body: "json",
  }),
  /** Commits a previewed plan in one transaction; the source Flow and its Agents never change. */
  duplicateFlow: operation<DuplicateFlowInput, FlowDuplicate>()({
    method: "POST",
    path: "/api/flows/:id/duplicate",
    body: "json",
  }),
  /** The latest saved revision with each Agent it references as a portable document. */
  exportFlow: operation<never, DefinitionExport<PortableFlowDocument>>()({
    method: "GET",
    path: "/api/flows/:id/export",
  }),
};
