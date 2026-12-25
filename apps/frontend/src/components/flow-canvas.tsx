import { exitDisplayName, studioExitLabel } from "../connection-label.ts";
import {
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { GripVertical, RotateCcw } from "lucide-react";
import {
  FINISH_BLOCK_ID,
  type AgentDefinition,
  type FlowBlock,
  type FlowDraft,
  type FlowGraph,
  type FlowReadiness,
  type ValidationIssue,
} from "@agent-easel/contracts";
import { cn } from "@/lib/utils";
import {
  addWire,
  canvasGraph,
  FINISH_SELECTION,
  FLOW_INPUT,
  type FlowCanvasSelection as CanvasBlockSelection,
  canConnect,
  exitRecipients,
  type BlockPosition,
  type CanvasBlock,
  type CanvasNode,
  type FlowWire,
  type WireTarget,
} from "../flow-graph.ts";
import { AUTHORING_DIMENSIONS, type WireSource } from "@agent-easel/flow-layout";
import {
  blockedSubflowReasons,
  computeSubflowPreviews,
  placementKey,
  type SubflowCollapseReason,
} from "../subflow-preview.ts";
import { SubflowCollapsedFooter } from "./subflow-group.tsx";
import {
  CanvasSurface,
  type CanvasBlockContent,
  type CanvasFinishContent,
  type CanvasFlowInputContent,
  type CanvasGesture,
  type CanvasPoints,
  type CanvasPort,
  type GrabOffset,
  type Placement,
} from "./canvas-surface.tsx";
import { DragButton } from "./drag-button.tsx";
import { finishIdentity } from "./finish-block.tsx";
import { StatusBadge } from "./status-badge.tsx";
import { blockIdentity, ConditionRoute, conditionRoutes, IdentityRows } from "./flow-block.tsx";
import { BLOCK_KINDS, blockReference, isSingleOutput, type ReferenceTone } from "../block-kind.ts";
import { issueTag, outputKey, type ReadinessMarks } from "./flow-readiness.tsx";
import { useSettings, useStudio } from "../settings-navigation.ts";
import type { NestedFlowBlock } from "../use-flow-block-focus.ts";

/** Places a block dragged by `grab` at viewport point x/y, or null when x/y is outside the canvas. */
export type DropAt = (x: number, y: number, grab: GrabOffset) => Placement | null;

/** Space the floating readiness summary covers above the graph. */
const READINESS_HEIGHT = 64;

type MoveDrag = Extract<CanvasGesture, { kind: "move" }>;
type ConnectDrag = Extract<CanvasGesture, { kind: "connect" }>;

type DragHandlers = Pick<
  ComponentProps<typeof DragButton>,
  "onDragStart" | "onDragMove" | "onDrop" | "onDragCancel"
>;

/**
 * A block or the Flow input being moved: its live position is shown, but the draft changes
 * only once, on a drop inside the canvas. A cancel or a drop outside the canvas keeps the
 * original position.
 */
function useMoveDrag(
  points: RefObject<CanvasPoints | null>,
  onMove: (moved: CanvasNode, position: BlockPosition) => void,
) {
  const [drag, setDrag] = useState<MoveDrag | null>(null);
  const grab = useRef<GrabOffset>({ x: 0, y: 0 });
  const place = (x: number, y: number) => points.current?.place(x, y, grab.current)?.position;
  return {
    drag,
    handlers: (node: CanvasNode): DragHandlers => ({
      onDragStart: (origin, button) => {
        grab.current = points.current?.grab(origin, button.closest("article") ?? button) ?? {
          x: 0,
          y: 0,
        };
        const position = place(origin.x, origin.y);
        if (position) setDrag({ kind: "move", node, position });
      },
      onDragMove: (x, y) => {
        const position = place(x, y);
        if (position) setDrag({ kind: "move", node, position });
      },
      onDrop: (x, y) => {
        setDrag(null);
        const position = place(x, y);
        if (position) onMove(node, position);
      },
      onDragCancel: () => setDrag(null),
    }),
  };
}

function useConnectDrag(
  surface: RefObject<HTMLElement | null>,
  points: RefObject<CanvasPoints | null>,
  graph: FlowGraph,
  onChange: (graph: FlowGraph) => void,
) {
  const [connect, setConnect] = useState<ConnectDrag | null>(null);
  const port = useRef<HTMLElement | null>(null);
  function targetAt(x: number, y: number, source: WireSource) {
    const hit = document.elementFromPoint(x, y);
    // Releasing over the source port itself is a no-op, not a self-connection.
    if (
      !hit ||
      !surface.current?.contains(hit) ||
      port.current?.contains(hit) ||
      hit.closest("[data-canvas-scope]")
    )
      return null;
    const targetBlockId = hit.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
    const targetEndingId = hit.closest<HTMLElement>("[data-ending-id]")?.dataset.endingId;
    const target: WireTarget | null = targetEndingId
      ? { targetBlockId: FINISH_BLOCK_ID, targetEndingId }
      : targetBlockId
        ? { targetBlockId }
        : null;
    if (!target) return null;
    return canConnect(graph, source, target) ? target : null;
  }
  return {
    connect,
    handlers: (source: WireSource): DragHandlers => {
      const follow = (x: number, y: number) => {
        const pointer = points.current?.at(x, y);
        if (!pointer) return;
        setConnect({ kind: "connect", source, pointer, target: targetAt(x, y, source) });
      };
      return {
        onDragStart: (_origin, button) => {
          port.current = button;
        },
        onDragMove: follow,
        onDrop: (x, y) => {
          const target = targetAt(x, y, source);
          port.current = null;
          setConnect(null);
          if (target) onChange(addWire(graph, { source, ...target }));
        },
        onDragCancel: () => {
          port.current = null;
          setConnect(null);
        },
      };
    },
  };
}

function moveGraphNode(
  graph: FlowGraph,
  moved: CanvasNode,
  position: BlockPosition,
  onChange: (graph: FlowGraph) => void,
  onEdit: (block: FlowBlock) => void,
) {
  if (moved.kind === "flow-input") {
    onChange({ ...graph, flowInput: { ...graph.flowInput, position } });
    return;
  }
  if (moved.kind === "finish") {
    if (graph.finish) onChange({ ...graph, finish: { ...graph.finish, position } });
    return;
  }
  const block = graph.blocks.find((item) => item.id === moved.blockId);
  if (block) onEdit({ ...block, position });
}

const dragPressClass =
  "flex w-full cursor-grab flex-col text-left outline-none focus-ring active:cursor-grabbing";

function grip(visible: boolean) {
  return (
    <GripVertical
      aria-hidden
      className={cn(
        "size-3.5 text-muted-foreground opacity-0 group-hover:opacity-100",
        visible && "opacity-100",
      )}
    />
  );
}

/**
 * Tags on a block's header: its first readiness issue, and on an Agent block a Revisit
 * instruction (never its text).
 */
function blockTags(block: FlowBlock, issue: ValidationIssue | undefined) {
  const revisit = block.kind === "agent" && !!block.revisitInstruction.trim();
  const fresh = block.kind === "agent" && block.revisitContext === "fresh";
  const issueId = `block-issue-${block.id}`;
  const revisitId = `revisit-instruction-${block.id}`;
  const revisitLabel =
    fresh && revisit
      ? "Fresh · Revisit instruction"
      : fresh
        ? "Fresh context"
        : "Revisit instruction";
  return {
    tags: (
      <>
        {issue && (
          <StatusBadge id={issueId} kind="error">
            {issueTag(issue)}
          </StatusBadge>
        )}
        {(revisit || fresh) && !issue && (
          <StatusBadge id={revisitId} kind="neutral" icon={RotateCcw}>
            {revisitLabel}
          </StatusBadge>
        )}
      </>
    ),
    describedBy: issue ? issueId : revisit || fresh ? revisitId : undefined,
  };
}

/**
 * An output port's handle for drawing a connection. It takes no focus; connections are drawn
 * only with a pointer.
 */
function connectionHandle(
  label: string,
  active: boolean,
  drag: DragHandlers,
  problem = false,
): CanvasPort {
  return {
    className: cn(
      "border-[1.5px] border-muted-foreground bg-background transition-colors group-hover/port:border-primary",
      problem && "border-destructive",
      active && "border-primary bg-primary",
    ),
    problem,
    handle: (frame: CSSProperties, circle) => (
      <DragButton
        aria-label={label}
        tabIndex={-1}
        className="group/port flex cursor-crosshair items-center justify-center rounded-full outline-none"
        style={frame}
        // Keeps focus where it was, so pressing the port neither blurs a panel field nor selects text.
        onMouseDown={(e) => e.preventDefault()}
        {...drag}
      >
        {circle}
      </DragButton>
    ),
  };
}

/** A hidden or removed wired exit keeps its own endpoint but cannot start a connection. */
const unavailablePort: CanvasPort = { className: "border-[1.5px] border-attention bg-background" };

const incomingPort =
  (accepting: boolean, problem = false) =>
  (pending: boolean): CanvasPort => ({
    className: cn(
      "border-[1.5px] border-muted-foreground bg-background transition-[width,height,top,left]",
      problem && "border-destructive",
      accepting && "border-primary",
      pending && "border-2 border-primary ring-4 ring-primary/25",
    ),
    highlighted: pending,
    problem,
  });

/**
 * The Flow input block: moved like a block and the source of wires to Agent blocks. Selecting
 * it opens its targets; it cannot be removed.
 */
function authoringFlowInput({
  dragging,
  connecting,
  issue,
  selected,
  onSelect,
  drag,
  connectFrom,
}: {
  dragging: boolean;
  selected: boolean;
  /** A wire is being drawn from its port. */
  connecting: boolean;
  issue: ValidationIssue | null;
  onSelect: () => void;
  drag: DragHandlers;
  connectFrom: DragHandlers;
}): CanvasFlowInputContent {
  return {
    className: cn(
      "group transition-colors hover:bg-accent",
      issue && "border-destructive",
      selected && "ring-2 ring-primary",
      dragging && "z-10 cursor-grabbing shadow-lift",
    ),
    press: (rows) => (
      <DragButton
        className={cn(dragPressClass, "rounded-lg")}
        aria-label="Flow input"
        {...drag}
        onClick={onSelect}
      >
        {rows}
      </DragButton>
    ),
    trailing: issue ? <StatusBadge kind="error">{issueTag(issue)}</StatusBadge> : grip(false),
    prompt: { kind: "none" },
    port: connectionHandle("Connect Flow input", connecting, connectFrom, issue !== null),
  };
}

/** The authoring canvas colour of each reference tone. */
const REFERENCE_TONES: Record<ReferenceTone, string> = {
  plain: "text-emphasis-foreground",
  continued: "text-brand-cyan",
  absent: "text-muted-foreground",
};

/**
 * One exit row: a Condition output's rule, then the exit's name and, for screen readers, its
 * recipients. A Condition output that is not connected shows its name in the error colour.
 */
function AuthoringExit({
  exit,
  route,
  recipients,
  unconnected,
}: {
  exit: CanvasBlock["exits"][number];
  /** When a Condition output is selected. */
  route: string;
  /** The names of the blocks its connections reach. */
  recipients: string;
  unconnected: boolean;
}) {
  return (
    <>
      {exit.source === "condition" ? (
        <ConditionRoute>{route}</ConditionRoute>
      ) : (
        <span className="flex-1" />
      )}
      <span
        className={cn(
          "truncate text-xs text-muted-foreground",
          unconnected && "text-destructive",
          exit.unavailable && "text-attention line-through",
        )}
      >
        {studioExitLabel(exit)}
      </span>
      {exit.unavailable && <span className="sr-only">{exit.unavailable}</span>}
      <span className="sr-only">→ {recipients || "finish here"}</span>
    </>
  );
}

/** The accessible name of an exit's connection handle. */
function exitPortLabel(exit: CanvasBlock["exits"][number], name: string) {
  if (isSingleOutput(exit)) return `Connect output of ${name}`;
  return exit.source === "condition"
    ? `Connect output ${exitDisplayName(exit)} of ${name}`
    : `Connect exit ${exitDisplayName(exit)} of ${name}`;
}

/** A block frame's look for its kind, selection, readiness issue and the gestures in progress. */
function blockFrameClass({
  kind,
  selected,
  issue,
  dimmed,
  dragging,
  connectTarget,
}: {
  kind: FlowBlock["kind"] | "finish";
  selected: boolean;
  issue: boolean;
  /** A wire from the Flow input can't reach this block. */
  dimmed: boolean;
  dragging: boolean;
  connectTarget: boolean;
}) {
  const dashedFrame = kind !== "finish" && BLOCK_KINDS[kind].dashedFrame;
  const selectedOnly = selected && !issue;
  return cn(
    "group bg-card transition-[background-color,border-color] hover:border-border-hover hover:bg-accent",
    dashedFrame && "border-dashed border-border-strong",
    // The selected 2 px edge is an outline drawn over the 1 px border and one pixel inside
    // it, so selection keeps the frame inside the box its geometry reserves. The border is
    // transparent so a dashed outline's gaps show the card, as a dashed border's do.
    selectedOnly &&
      "border-transparent outline-2 -outline-offset-2 outline-primary ring-4 ring-primary/20 hover:border-transparent",
    selectedOnly && dashedFrame && "outline-dashed",
    // A Block with an issue keeps its Error edge; selection adds the indigo ring outside it.
    issue &&
      "border-transparent outline-2 -outline-offset-2 outline-destructive hover:border-transparent",
    issue && selected && "ring-2 ring-primary",
    dimmed && "opacity-40",
    dragging && "z-10 cursor-grabbing shadow-lift",
    connectTarget && "ring-2 ring-primary/30",
  );
}

function subflowCollapsedFooter(
  block: CanvasBlock,
  flows: ReadonlyMap<string, FlowDraft>,
  collapseReason: SubflowCollapseReason | undefined,
  onExpandSubflow: () => void,
) {
  if (block.kind !== "subflow") return undefined;
  const childFlow = block.flowId ? flows.get(block.flowId) : undefined;
  return (
    <SubflowCollapsedFooter
      block={block}
      childFlow={childFlow}
      reason={collapseReason}
      onExpand={collapseReason === undefined && childFlow ? onExpandSubflow : undefined}
    />
  );
}

function authoringExitPort(
  exit: CanvasBlock["exits"][number],
  name: string,
  connectingExitId: string | null,
  unconnected: boolean,
  connectFrom: (exit: CanvasBlock["exits"][number]) => DragHandlers,
): CanvasPort {
  if (exit.unavailable) return unavailablePort;
  return connectionHandle(
    exitPortLabel(exit, name),
    connectingExitId === exit.id,
    connectFrom(exit),
    unconnected,
  );
}

type AuthoringBlockArgs = {
  graph: FlowGraph;
  recipients: ReturnType<typeof exitRecipients>;
  block: CanvasBlock;
  agents: readonly AgentDefinition[];
  flows: ReadonlyMap<string, FlowDraft>;
  marks: ReadinessMarks;
  selected: boolean;
  dragging: boolean;
  connectTarget: boolean;
  connectingExitId: string | null;
  fromFlowInput: boolean;
  collapseReason: SubflowCollapseReason | undefined;
  onExpandSubflow: () => void;
  onSelect: () => void;
  drag: DragHandlers;
  connectFrom: (exit: CanvasBlock["exits"][number]) => DragHandlers;
};

function authoringBlockText(
  block: CanvasBlock,
  names: Parameters<typeof blockReference>[1] & Parameters<typeof conditionRoutes>[1],
  trailing?: ReactNode,
) {
  const name = block.name || "Unnamed block";
  const reference = blockReference(block, names).card;
  return {
    name,
    route: conditionRoutes(block, names),
    identity: blockIdentity({
      kind: block.kind,
      name,
      label: reference.label,
      value: reference.value,
      valueClassName: REFERENCE_TONES[reference.tone],
      trailing,
    }),
  };
}

/** An editable block: dragged by its identity rows, with a connection handle on each usable exit. */
function authoringBlock(args: AuthoringBlockArgs): CanvasBlockContent {
  const { block, selected, fromFlowInput, marks } = args;
  const issue = marks.blocks.get(block.id)?.[0]?.issue;
  const { tags, describedBy } = blockTags(block, issue);
  const unconnected = (exitId: string) => marks.unconnectedOutputs.has(outputKey(block.id, exitId));
  const { name, route, identity } = authoringBlockText(
    block,
    { graph: args.graph, agents: args.agents, flows: args.flows },
    <>
      {tags}
      {grip(selected)}
    </>,
  );
  const flowInputTarget = block.kind === "agent" || block.kind === "subflow";
  return {
    className: blockFrameClass({
      kind: block.kind,
      selected,
      issue: issue !== undefined,
      dimmed: fromFlowInput && !flowInputTarget,
      dragging: args.dragging,
      connectTarget: args.connectTarget,
    }),
    press: {
      covers: "identity",
      render: (rows) => (
        <DragButton
          className={cn(dragPressClass, "rounded-t-lg")}
          aria-label={`${BLOCK_KINDS[block.kind].name} ${name}`}
          aria-describedby={describedBy}
          aria-pressed={selected}
          {...args.drag}
          onClick={args.onSelect}
        >
          {rows}
        </DragButton>
      ),
    },
    header: identity.header,
    title: identity.title,
    exit: (exit) => (
      <AuthoringExit
        exit={exit}
        route={route(exit.id)}
        recipients={args.recipients(block.id, exit.id).join(", ")}
        unconnected={unconnected(exit.id)}
      />
    ),
    exitPort: (exit) =>
      authoringExitPort(exit, name, args.connectingExitId, unconnected(exit.id), args.connectFrom),
    incomingPort: incomingPort(
      fromFlowInput && flowInputTarget,
      marks.blocks.get(block.id)?.some(({ issue }) => issue.code === "join_sources_required"),
    ),
    footers: [],
    subflowBadge: tags,
    subflowFooter: subflowCollapsedFooter(
      block,
      args.flows,
      args.collapseReason,
      args.onExpandSubflow,
    ),
  };
}

function authoringFinish({
  marks,
  selected,
  dragging,
  connectTarget,
  pendingSource,
  onSelect,
  drag,
}: {
  marks: ReadinessMarks;
  selected: boolean;
  dragging: boolean;
  connectTarget: boolean;
  pendingSource: WireSource | null;
  onSelect: () => void;
  drag: DragHandlers;
}): CanvasFinishContent {
  const issue = marks.finish[0]?.issue;
  const issueId = "finish-issue";
  return {
    state: { kind: "authoring", unconnected: marks.unconnectedEndings },
    className: blockFrameClass({
      kind: "finish",
      selected,
      issue: issue !== undefined,
      dimmed: pendingSource?.kind === "flow-input",
      dragging,
      connectTarget,
    }),
    press: (rows) => (
      <DragButton
        className={cn(dragPressClass, "rounded-t-lg")}
        aria-label="Finish"
        aria-describedby={issue ? issueId : undefined}
        aria-pressed={selected}
        {...drag}
        onClick={onSelect}
      >
        {rows}
      </DragButton>
    ),
    trailing: (
      <>
        {issue && (
          <StatusBadge id={issueId} kind="error">
            {issueTag(issue)}
          </StatusBadge>
        )}
        {grip(selected)}
      </>
    ),
    endingPort: (ending, pending) =>
      incomingPort(false, marks.unconnectedEndings.has(ending.id))(pending),
  };
}

/** The identity rows of a new block as this canvas draws them, for the block library's drag ghost. */
export function BlockPreview({
  kind,
  name,
  label,
  value,
  className,
  style,
}: {
  kind: FlowBlock["kind"];
  name: string;
  label: string;
  value: string;
  className?: string;
  style?: CSSProperties;
}) {
  const rows = AUTHORING_DIMENSIONS.block;
  const identity = blockIdentity({ kind, name, label, value });
  return (
    <div
      aria-hidden
      className={cn(
        "rounded-lg bg-card",
        BLOCK_KINDS[kind].dashedFrame && "border-dashed border-border-strong",
        className,
      )}
      style={{ ...style, width: rows.width, borderWidth: rows.border }}
    >
      <IdentityRows rows={rows} header={identity.header} title={identity.title} />
    </div>
  );
}

const NO_UNCONNECTED_ENDINGS: ReadonlySet<string> = new Set();

export function FinishPreview({ className, style }: { className?: string; style?: CSSProperties }) {
  const rows = AUTHORING_DIMENSIONS.block;
  const identity = finishIdentity({ kind: "authoring", unconnected: NO_UNCONNECTED_ENDINGS }, 0);
  return (
    <div
      aria-hidden
      className={cn("rounded-lg bg-card", className)}
      style={{ ...style, width: rows.width, borderWidth: rows.border }}
    >
      <IdentityRows
        rows={{ header: rows.header, title: AUTHORING_DIMENSIONS.finish.title }}
        header={identity.header}
        title={identity.title}
      />
    </div>
  );
}

/** How a gesture in progress involves one block. */
function blockGesture(drag: MoveDrag | null, connect: ConnectDrag | null, blockId: string) {
  const source = connect?.source;
  return {
    dragging: drag?.node.kind === "block" && drag.node.blockId === blockId,
    connectTarget:
      connect?.target?.targetEndingId === undefined && connect?.target?.targetBlockId === blockId,
    connectingExitId:
      source?.kind === "exit" && source.sourceBlockId === blockId ? source.exitId : null,
  };
}

type FlowCanvasProps = {
  ref: RefObject<HTMLElement | null>;
  graph: FlowGraph;
  agents: readonly AgentDefinition[];
  flows: readonly FlowDraft[];
  readiness: FlowReadiness | null;
  /** Where readiness issues mark the Flow input, Blocks and Condition outputs. */
  marks: ReadinessMarks;
  selected: CanvasBlockSelection | null;
  selectedWire: FlowWire | null;
  /** Blocks the view keeps visible: the selected Block and the next one. */
  reveal: readonly CanvasBlockSelection[];
  revealRequest?: number | undefined;
  nestedSelection: NestedFlowBlock | null;
  onSelectNested: (path: readonly string[], blockId: string) => void;
  /** Scopes the view: a new Flow opens at its entry view. */
  flowId: string;
  savedGraph: FlowGraph | undefined;
  busy: boolean;
  /** Returns placement without exposing the canvas view transform to the library. */
  placementRef: RefObject<DropAt | null>;
  onSelect: (blockId: CanvasBlockSelection | null) => void;
  onSelectWire: (wire: FlowWire) => void;
  onDeleteWire: (wire: FlowWire) => void;
  onEdit: (block: FlowBlock) => void;
  onChange: (graph: FlowGraph) => void;
  /** Whether an Auto-arrange run is in progress. */
  onArranging: (arranging: boolean) => void;
};

/** The move and connect gestures, and the placement of library drops, in canvas positions. */
function useAuthoringGestures({
  ref,
  graph,
  placementRef,
  onEdit,
  onChange,
}: Pick<FlowCanvasProps, "ref" | "graph" | "placementRef" | "onEdit" | "onChange">) {
  const points = useRef<CanvasPoints | null>(null);
  useImperativeHandle(
    placementRef,
    () => (x, y, grab) => points.current?.place(x, y, grab) ?? null,
  );
  const move = useMoveDrag(points, (moved, position) =>
    moveGraphNode(graph, moved, position, onChange, onEdit),
  );
  const connect = useConnectDrag(ref, points, graph, onChange);
  return { points, move, connect, gesture: move.drag ?? connect.connect };
}

/** What the Flow input block and each block show, given the gestures in progress. */
function authoringContent({
  graph,
  agents,
  flowMap,
  blocked,
  marks,
  selected,
  onSelect,
  onExpandSubflow,
  gestures: { move, connect },
}: Pick<FlowCanvasProps, "graph" | "agents" | "marks" | "selected" | "onSelect"> & {
  flowMap: ReadonlyMap<string, FlowDraft>;
  blocked: ReadonlyMap<string, SubflowCollapseReason>;
  onExpandSubflow: (blockId: string) => void;
  gestures: ReturnType<typeof useAuthoringGestures>;
}) {
  const fromFlowInput = connect.connect?.source.kind === "flow-input";
  const recipients = exitRecipients(graph);
  return {
    flowInput: authoringFlowInput({
      dragging: move.drag?.node.kind === "flow-input",
      connecting: fromFlowInput,
      issue: marks.flowInput,
      selected: selected === FLOW_INPUT,
      onSelect: () => onSelect(FLOW_INPUT),
      drag: move.handlers({ kind: "flow-input" }),
      connectFrom: connect.handlers({ kind: "flow-input" }),
    }),
    finish: authoringFinish({
      marks,
      selected: selected === FINISH_SELECTION,
      dragging: move.drag?.node.kind === "finish",
      connectTarget: connect.connect?.target?.targetEndingId !== undefined,
      pendingSource: connect.connect?.source ?? null,
      onSelect: () => onSelect(FINISH_SELECTION),
      drag: move.handlers({ kind: "finish" }),
    }),
    block: (block: CanvasBlock) =>
      authoringBlock({
        graph,
        recipients,
        block,
        agents,
        flows: flowMap,
        marks,
        selected: selected === block.id,
        fromFlowInput,
        collapseReason: blocked.get(block.id),
        onExpandSubflow: () => onExpandSubflow(block.id),
        ...blockGesture(move.drag, connect.connect, block.id),
        onSelect: () => onSelect(block.id),
        drag: move.handlers({ kind: "block", blockId: block.id }),
        connectFrom: (exit) =>
          connect.handlers({ kind: "exit", sourceBlockId: block.id, exitId: exit.id }),
      }),
  };
}

const EMPTY_BLOCKED_SUBFLOWS: ReadonlyMap<string, SubflowCollapseReason> = new Map();
const NO_COLLAPSED_PATHS: ReadonlySet<string> = new Set();

function inspectedBlock(
  block: CanvasBlock,
  scope: string,
  root: FlowGraph,
  selection: NestedFlowBlock,
  onSelect: FlowCanvasProps["onSelectNested"],
  agents: readonly AgentDefinition[],
  flows: ReadonlyMap<string, FlowDraft>,
  onExpand: (path: string) => void,
): CanvasBlockContent {
  const path = scope.split("/").slice(1).map(decodeURIComponent);
  let graph = root;
  for (const id of path) {
    const placement = graph.blocks.find((block) => block.id === id);
    if (placement?.kind !== "subflow" || !placement.flowId) break;
    graph = flows.get(placement.flowId)?.graph ?? graph;
  }
  const selected =
    block.id === selection.block.id && scope === selection.path.reduce(placementKey, "");
  const { name, route, identity } = authoringBlockText(block, { graph, agents, flows });
  return {
    className: blockFrameClass({
      kind: block.kind,
      selected,
      issue: false,
      dimmed: false,
      dragging: false,
      connectTarget: false,
    }),
    press: {
      covers: "identity",
      render: (rows) => (
        <button
          type="button"
          className={cn(dragPressClass, "rounded-t-lg")}
          aria-label={`${BLOCK_KINDS[block.kind].name} ${name}`}
          aria-pressed={selected}
          onClick={() => onSelect(path, block.id)}
        >
          {rows}
        </button>
      ),
    },
    header: identity.header,
    title: identity.title,
    exit: (exit) => (
      <AuthoringExit
        exit={exit}
        route={route(exit.id)}
        recipients={exitRecipients(graph)(block.id, exit.id).join(", ")}
        unconnected={false}
      />
    ),
    exitPort: () => incomingPort(false)(false),
    incomingPort: incomingPort(false),
    footers:
      block.kind === "subflow"
        ? [
            subflowCollapsedFooter(block, flows, undefined, () =>
              onExpand(placementKey(scope, block.id)),
            ),
          ]
        : [],
  };
}

function useSubflowPreviews({
  flowId,
  graph,
  agents,
  flows,
  readiness,
  nestedSelection,
}: Pick<
  FlowCanvasProps,
  "flowId" | "graph" | "agents" | "flows" | "readiness" | "nestedSelection"
>) {
  const [expansion, setExpansion] = useState<{
    collapsed: ReadonlySet<string>;
    focused: string | null;
  }>(() => ({ collapsed: new Set(), focused: null }));
  const { collapsed } = expansion;
  const focusPath = nestedSelection?.path.reduce(placementKey, "");
  const focusRequest = nestedSelection?.request;
  const focused = focusPath ? `${focusRequest}:${focusPath}` : null;
  if (expansion.focused !== focused) {
    setExpansion({
      focused,
      collapsed: focusPath
        ? new Set(
            [...collapsed].filter(
              (path) => path !== focusPath && !focusPath.startsWith(`${path}/`),
            ),
          )
        : new Set([...collapsed].filter((path) => path.split("/").length === 2)),
    });
  }
  const flowMap = useMemo(() => new Map(flows.map((flow) => [flow.id, flow])), [flows]);
  const hasSubflows = useMemo(
    () => graph.blocks.some((block) => block.kind === "subflow"),
    [graph.blocks],
  );
  const blocked = useMemo(
    () => (hasSubflows ? blockedSubflowReasons(graph, readiness, flowMap) : EMPTY_BLOCKED_SUBFLOWS),
    [hasSubflows, graph, readiness, flowMap],
  );
  const subflowPreviews = useMemo(
    () =>
      hasSubflows
        ? computeSubflowPreviews({
            rootFlowId: flowId,
            graph: canvasGraph(graph, agents, flowMap),
            flows: flowMap,
            agents,
            dimensions: AUTHORING_DIMENSIONS,
            collapsed: NO_COLLAPSED_PATHS,
            collapsedPaths: collapsed,
            blocked,
          })
        : undefined,
    [hasSubflows, flowId, graph, agents, flowMap, collapsed, blocked],
  );
  const toggleCollapse = useCallback((path: string, collapse: boolean) => {
    setExpansion((current) => {
      const next = new Set(current.collapsed);
      if (collapse) next.add(path);
      else next.delete(path);
      return { ...current, collapsed: next };
    });
  }, []);
  const expandSubflow = useCallback(
    (blockId: string) => toggleCollapse(placementKey("", blockId), false),
    [toggleCollapse],
  );
  const collapseSubflow = useCallback(
    (blockId: string) => toggleCollapse(blockId, true),
    [toggleCollapse],
  );
  return { flowMap, blocked, subflowPreviews, expandSubflow, collapseSubflow, toggleCollapse };
}

/** The editable Flow graph on the canvas surface: moving, connecting and selecting. */
export function FlowCanvas({ ref, placementRef, ...rest }: FlowCanvasProps) {
  const studio = useStudio();
  const settings = useSettings();
  const { flowMap, blocked, subflowPreviews, expandSubflow, collapseSubflow, toggleCollapse } =
    useSubflowPreviews({
      flowId: rest.flowId,
      graph: rest.graph,
      agents: rest.agents,
      flows: rest.flows,
      readiness: rest.readiness,
      nestedSelection: rest.nestedSelection,
    });
  const gestures = useAuthoringGestures({
    ref,
    placementRef,
    graph: rest.graph,
    onEdit: rest.onEdit,
    onChange: rest.onChange,
  });
  const content = authoringContent({
    graph: rest.graph,
    agents: rest.agents,
    flowMap,
    blocked,
    marks: rest.marks,
    selected: rest.selected,
    onSelect: rest.onSelect,
    onExpandSubflow: expandSubflow,
    gestures,
  });
  return (
    <CanvasSurface
      ref={ref}
      label="Flow canvas"
      scope={rest.savedGraph ? rest.flowId : null}
      shown={studio?.tab === "flows" && !settings}
      graph={rest.graph}
      agents={rest.agents}
      flows={flowMap}
      previewAgents={rest.agents}
      subflowPreviews={subflowPreviews}
      nested={
        rest.nestedSelection
          ? {
              authoring: true,
              rootId: rest.flowId,
              collapsed: NO_COLLAPSED_PATHS,
              block: (scope, block) =>
                inspectedBlock(
                  block,
                  scope,
                  rest.graph,
                  rest.nestedSelection!,
                  rest.onSelectNested,
                  rest.agents,
                  flowMap,
                  (path) => toggleCollapse(path, false),
                ),
              header: () => null,
              input: () => ({
                className: "bg-card",
                press: (rows) => <div>{rows}</div>,
                prompt: { kind: "none" },
                port: incomingPort(false)(false),
              }),
              finish: () => ({
                state: { kind: "authoring", unconnected: NO_UNCONNECTED_ENDINGS },
                className: "bg-card",
                press: (rows) => <div>{rows}</div>,
                endingPort: () => incomingPort(false)(false),
              }),
              reveal: {
                path: [...rest.nestedSelection.path, rest.nestedSelection.block.id].reduce(
                  placementKey,
                  "",
                ),
                request: rest.nestedSelection.request,
              },
              pause: 0,
              resume: () => {},
            }
          : undefined
      }
      onCollapseSubflow={(id) => collapseSubflow(rest.nestedSelection ? id : placementKey("", id))}
      dimensions={AUTHORING_DIMENSIONS}
      reservedFooters={0}
      flowInput={content.flowInput}
      finish={content.finish}
      block={content.block}
      wires={{
        kind: "curved",
        label: "Directed connections",
        selected: rest.selectedWire,
        onSelect: rest.onSelectWire,
        onDelete: rest.onDeleteWire,
      }}
      covered={{ top: READINESS_HEIGHT }}
      reveal={rest.reveal}
      revealRequest={rest.revealRequest}
      arrangement={{
        busy: rest.busy,
        saved: rest.savedGraph,
        commit: rest.onChange,
        onArranging: rest.onArranging,
      }}
      gesture={gestures.gesture}
      points={gestures.points}
      onTap={() => rest.onSelect(null)}
    />
  );
}
