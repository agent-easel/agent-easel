import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  runOperations,
  type FlowBlock,
  type OperationDefinition,
  type OperationOutput,
  type OperationParameterValues,
  type RunDetail,
  type SubflowInvocationPage,
} from "@agent-easel/contracts";
import type { ProgressRow } from "@agent-easel/domain-validation";
import { OfflineCache } from "../src/access/offline-cache.ts";
import { PairingChanged, PairingScope } from "../src/access/pairing-scope.ts";
import { AccessFailure } from "../src/access/server-access.ts";
import { RUN_REFRESH_MS } from "../src/runs/refresh.ts";
import {
  PagedRunDetailReader,
  RunDetailStore,
  progressRows,
  type SerializedRunDetail,
  runScope,
  type PairedCall,
  type RunDetailReader,
} from "../src/runs/run-detail.ts";
import {
  activated,
  agentBlock,
  atMinute,
  detailRun,
  draft,
  graph,
  invocation,
  invocationPath,
  placement,
  runBlock,
  subflowBlock,
} from "./support/run-detail.ts";
import { PhoneStorage, pairedWith } from "./support/phone-storage.ts";

const operations = runOperations as unknown as Record<string, OperationDefinition>;

const REVIEW = "flow-review";

const page = (
  invocations: SubflowInvocationPage["invocations"],
  nextCursor: string | null = null,
): SubflowInvocationPage => ({ invocations, highWater: invocations.length, nextCursor });

const inner: RunDetail = detailRun({
  definitions: {
    flow: draft("flow", "Spec → Ship", graph([agentBlock("worker", "Implementer")])),
    agents: [],
    subflows: [
      draft(
        "flow-review",
        "Review",
        graph([
          agentBlock("review", "Reviewer"),
          subflowBlock("nested", "Nested reviewer", REVIEW),
        ]),
      ),
    ],
  },
  subflows: [placement("sub", "tpl-sub", null, 1)],
  blocks: [],
});

const named = (answers: Record<string, (values: readonly string[]) => unknown>) => {
  const seen: string[] = [];
  const call: PairedCall = <D extends OperationDefinition>(
    definition: D,
    values?: OperationParameterValues<D>,
  ) => {
    const name = Object.keys(operations).find((key) => operations[key] === definition)!;
    seen.push(`${name}:${(values ?? []).join(",")}`);
    return Promise.resolve(answers[name]?.(values ?? []) ?? {}) as Promise<OperationOutput<D>>;
  };
  return { call, seen };
};

const pagesFor =
  (pages: Readonly<Record<string, readonly SubflowInvocationPage[]>>) =>
  (values: readonly string[]) => {
    const blockId = values[1] ?? "";
    const pageIndex = values[3] === "" ? 0 : 1;
    return pages[blockId]?.[pageIndex] ?? page([]);
  };

const rowStates = (rows: readonly ProgressRow[]) =>
  rows.map((row) => ("name" in row ? `${row.name}:${row.state}` : "parallel"));

const scriptedStore = (detail: RunDetail) => {
  const state = { failing: false, scopes: [] as string[][] };
  const reader: RunDetailReader = {
    read: async (_runId, scope = []) => {
      if (state.failing) throw new Error("Server unreachable.");
      state.scopes.push([...scope]);
      return { detail, invocations: new Map(), evidence: new Map() };
    },
  };
  return { store: new RunDetailStore({ runId: "run", reader, scope: new PairingScope() }), state };
};

const countingStore = (detail: RunDetail, clock = { at: 0 }) => {
  const counted = { reads: 0 };
  const reader: RunDetailReader = {
    read: async () => {
      counted.reads += 1;
      return { detail, invocations: new Map(), evidence: new Map() };
    },
  };
  return {
    counted,
    clock,
    store: new RunDetailStore({
      runId: "run",
      reader,
      scope: new PairingScope(),
      now: () => clock.at,
    }),
  };
};

test("opening a Run reads it and every page of its Subflow placements", async () => {
  // Arrange
  const { call, seen } = named({
    getRun: () => inner,
    listSubflowInvocations: pagesFor({
      sub: [
        page(
          [invocation("inv-1", 1, "sub", REVIEW), invocation("inv-2", 2, "sub", REVIEW)],
          "cursor-2",
        ),
        page([invocation("inv-3", 3, "sub", REVIEW)]),
      ],
    }),
  });

  // Act
  const bundle = await new PagedRunDetailReader(call, new PairingScope()).read("run");

  // Assert
  assert.deepEqual([...bundle.invocations.keys()], ["inv-1", "inv-2", "inv-3"]);
  assert.ok(seen.includes("listSubflowInvocations:run,sub,,"));
  assert.ok(seen.includes("listSubflowInvocations:run,sub,,cursor-2"));
});

test("opening a Subflow reads its ancestors and the placements inside it", async () => {
  // Arrange
  const outer = invocation("inv-2", 2, "sub", REVIEW);
  const nested = invocation("inv-9", 1, "inner", REVIEW, { parentInvocationId: "inv-2" });
  const { call, seen } = named({
    getRun: () => inner,
    getSubflowInvocation: () =>
      invocationPath(
        outer,
        [placement("inner", "tpl-inner", null, 1, "inv-2")],
        [invocation("inv-0", 1, "sub", REVIEW)],
      ),
    listSubflowInvocations: pagesFor({
      sub: [page([invocation("inv-1", 1, "sub", REVIEW), outer])],
      inner: [page([nested])],
    }),
  });

  // Act
  const bundle = await new PagedRunDetailReader(call, new PairingScope()).read("run", ["inv-2"]);

  // Assert
  assert.deepEqual([...bundle.invocations.keys()], ["inv-0", "inv-2", "inv-1", "inv-9"]);
  assert.ok(seen.includes("listSubflowInvocations:run,inner,,"));
});

test("a Subflow scope shows its own visits and the Subflow placed inside it", async () => {
  // Arrange
  const visit = {
    ...runBlock("inv-2/review", "Reviewer", "finished"),
    templateBlockId: "review",
    invocationId: "inv-2",
  };
  const outer = invocation("inv-2", 2, "sub", REVIEW, {
    blocks: [
      visit,
      {
        ...runBlock("inv-2/nested", "Nested reviewer", "working"),
        templateBlockId: "nested",
        invocationId: "inv-2",
      },
    ],
  });
  const scoped = {
    ...inner,
    activations: [activated("act-review", "inv-2/review", "start:", atMinute(35))],
  };
  const { call } = named({
    getRun: () => scoped,
    getSubflowInvocation: () =>
      invocationPath(outer, [placement("inv-2/nested", "nested", null, 1, "inv-2")]),
    listSubflowInvocations: pagesFor({
      sub: [page([outer])],
      "inv-2/nested": [
        page([invocation("inv-9", 1, "inv-2/nested", REVIEW, { parentInvocationId: "inv-2" })]),
      ],
    }),
  });
  const bundle = await new PagedRunDetailReader(call, new PairingScope()).read("run", ["inv-2"]);

  // Act
  const rows = progressRows(bundle, ["inv-2"]);

  // Assert
  assert.deepEqual(rowStates(rows), ["Reviewer:finished", "Nested reviewer:working"]);
});

test("the last result of a Subflow visit is its own Result", async () => {
  // Arrange
  const returned = invocation("inv-2", 2, "sub", REVIEW, {
    state: "returned",
    completedAt: atMinute(50),
    ending: {
      endingId: "done",
      endingName: "Approved",
      output: "Ship it",
      outputMissing: false,
      sourceBlockId: "inv-2/review",
      exitId: "done",
      authorBlockId: "inv-2/review",
      origin: null,
      deliveryId: "delivery",
      acceptedAt: atMinute(49),
      delivery: "released",
      releasedAt: atMinute(50),
      cancelledAt: null,
      recipientCount: 1,
      recipients: [],
    },
  });
  const { call } = named({
    getRun: () => inner,
    getSubflowInvocation: () => invocationPath(returned, []),
    listSubflowInvocations: pagesFor({ sub: [page([returned])] }),
  });
  const bundle = await new PagedRunDetailReader(call, new PairingScope()).read("run", ["inv-2"]);

  // Act
  const scope = runScope(bundle, ["inv-2"]);

  // Assert
  assert.equal(scope.result?.endingName, "Approved");
  assert.equal(scope.input, "Review the change");
});

test("the detail store reads every open scope together and survives a failed refresh", async () => {
  // Arrange
  const { store, state } = scriptedStore(inner);
  store.open("detail", []);
  await store.refresh(true);

  // Act
  store.open("subflow", ["inv-2"]);
  await store.refresh(true);
  state.failing = true;
  await store.refresh(true);
  const failed = store.getSnapshot();
  state.failing = false;
  store.close("subflow");
  await store.refresh(true);

  // Assert
  assert.deepEqual(state.scopes, [[], ["inv-2"], []]);
  assert.equal(failed.error, "Server unreachable.");
  assert.equal(failed.bundle?.detail, inner);
  assert.equal(store.getSnapshot().error, null);
});

test("an open Run detail reads again once its interval has passed", async () => {
  // Arrange
  const { clock, counted, store } = countingStore(detailRun());
  store.open("detail", []);
  await store.refresh(true);

  // Act
  await store.poll();
  clock.at = RUN_REFRESH_MS + 1;
  await store.poll();

  // Assert
  assert.equal(counted.reads, 2);
});

const settled = () => new Promise((resolve) => setImmediate(resolve));

function offlinePhone() {
  const storage = new PhoneStorage();
  const pairing = pairedWith("AA", "pairing-1");
  const scope = new PairingScope();
  const slot = () =>
    new OfflineCache({ local: storage, pairing, scope }).slot<SerializedRunDetail>("detail:run");
  const reading = (reader: RunDetailReader) =>
    new RunDetailStore({ runId: "run", reader, scope, cache: slot() });
  return { scope, pairing, reading };
}

const answering = (detail: RunDetail): RunDetailReader => ({
  read: () =>
    Promise.resolve({
      detail,
      invocations: new Map([["inv-1", invocation("inv-1", 1, "sub", REVIEW)]]),
      evidence: new Map(),
    }),
});

const unreachableReader: RunDetailReader = {
  read: () => Promise.reject(new AccessFailure("unreachable")),
};

test("an unreachable server keeps the open Run, its refresh time and shows no error", async () => {
  // Arrange
  const { reading } = offlinePhone();
  const live = { reader: answering(inner) };
  const store = reading({ read: (runId, scope) => live.reader.read(runId, scope) });
  store.open("detail", []);
  await store.refresh(true);
  const shown = store.getSnapshot();
  live.reader = unreachableReader;

  // Act
  await store.refresh(true);

  // Assert
  const kept = store.getSnapshot();
  assert.equal(kept.bundle, shown.bundle);
  assert.equal(kept.fetchedAt, shown.fetchedAt);
  assert.equal(kept.error, null);
});

test("a restarted phone opens the cached Run with its Subflow visits and refresh time while offline", async () => {
  // Arrange
  const { reading } = offlinePhone();
  const first = reading(answering(inner));
  first.open("detail", []);
  await first.refresh(true);
  const refreshed = first.getSnapshot().fetchedAt;
  await settled();
  const restarted = reading(unreachableReader);

  // Act
  restarted.open("detail", []);
  await settled();
  await settled();

  // Assert
  const shown = restarted.getSnapshot();
  assert.equal(shown.fetchedAt, refreshed);
  assert.deepEqual(shown.bundle?.detail, inner);
  assert.deepEqual([...(shown.bundle?.invocations.keys() ?? [])], ["inv-1"]);
});

test("a Subflow whose Condition still has the rules of an older host opens with its progress", () => {
  // Arrange
  const older = {
    id: "gate",
    name: "Gate",
    kind: "condition",
    position: { x: 0, y: 0 },
    rules: [{ id: "third", name: "Third round", fromArrival: 3 }],
    otherwise: { id: "otherwise" },
  } as unknown as FlowBlock;
  const detail = detailRun({
    definitions: {
      ...inner.definitions,
      subflows: [draft(REVIEW, "Review", graph([agentBlock("review", "Reviewer"), older]))],
    },
    subflows: [placement("sub", "tpl-sub", null, 1)],
    blocks: [],
  });
  const visit = invocation("inv-1", 1, "sub", REVIEW, {
    blocks: [
      { ...runBlock("inv-1/review", "Reviewer", "working"), templateBlockId: "review" },
      { ...runBlock("inv-1/gate", "Gate", "finished"), templateBlockId: "gate" },
    ],
  });
  const bundle = { detail, invocations: new Map([["inv-1", visit]]), evidence: new Map() };

  // Act
  const opened = runScope(bundle, ["inv-1"]);

  // Assert
  assert.deepEqual(
    opened.definitions.flow.graph.blocks.map((block) => block.id),
    ["inv-1/review", "inv-1/gate"],
  );
});

test("a pairing change empties the open Run and drops an answer still on its way", async () => {
  // Arrange
  const { reading, scope } = offlinePhone();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const store = reading({
    read: async () => {
      await held;
      return { detail: inner, invocations: new Map(), evidence: new Map() };
    },
  });
  store.open("detail", []);
  await settled();

  // Act
  scope.advance();
  release();
  await settled();
  await settled();

  // Assert
  assert.deepEqual(store.getSnapshot(), {
    bundle: null,
    error: null,
    fetchedAt: null,
  });
});

test("a read that began under a superseded pairing sends no further request", async () => {
  // Arrange
  const scope = new PairingScope();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const { call, seen: sent } = named({
    getRun: async () => {
      await held;
      return inner;
    },
    listSubflowInvocations: () => page([]),
  });
  const reading = new PagedRunDetailReader(call, scope).read("run");
  await settled();

  // Act
  scope.advance();
  release();

  // Assert
  await assert.rejects(reading, PairingChanged);
  assert.deepEqual(sent, ["getRun:run"]);
});

test("Subflow placements learned under one pairing are not read under the next", async () => {
  // Arrange
  const scope = new PairingScope();
  const answers = [inner, detailRun()];
  const { call, seen } = named({
    getRun: () => answers.shift(),
    listSubflowInvocations: () => page([]),
  });
  const reader = new PagedRunDetailReader(call, scope);
  await reader.read("run");
  seen.length = 0;

  // Act
  scope.advance();
  await reader.read("run");

  // Assert
  assert.deepEqual(seen, ["getRun:run"]);
});

test("a Run whose answers are the ones already held keeps its bundle", async () => {
  // Arrange
  const visits = page([invocation("inv-1", 1, "sub", REVIEW)]);
  const { call } = named({ getRun: () => inner, listSubflowInvocations: () => visits });
  const reader = new PagedRunDetailReader(call, new PairingScope());
  const first = await reader.read("run");

  // Act
  const again = await reader.read("run");

  // Assert
  assert.equal(again, first);
});

test("a changed page of Subflow visits gives the Run a new bundle", async () => {
  // Arrange
  const pages = [
    page([invocation("inv-1", 1, "sub", REVIEW)]),
    page([invocation("inv-1", 1, "sub", REVIEW), invocation("inv-2", 2, "sub", REVIEW)]),
  ];
  const { call } = named({ getRun: () => inner, listSubflowInvocations: () => pages.shift()! });
  const reader = new PagedRunDetailReader(call, new PairingScope());
  const first = await reader.read("run");

  // Act
  const changed = await reader.read("run");

  // Assert
  assert.equal(changed.detail, first.detail);
  assert.deepEqual([...changed.invocations.keys()], ["inv-1", "inv-2"]);
});

test("only the Runs read last keep their bundles", async () => {
  // Arrange
  const visits = page([invocation("inv-1", 1, "sub", REVIEW)]);
  const { call } = named({ getRun: () => inner, listSubflowInvocations: () => visits });
  const reader = new PagedRunDetailReader(call, new PairingScope());
  const first = await reader.read("run-0");
  const [second] = await Promise.all(
    Array.from({ length: 8 }, (_, index) => reader.read(`run-${index + 1}`)),
  );

  // Act
  const kept = await reader.read("run-1");
  const forgotten = await reader.read("run-0");

  // Assert
  assert.equal(kept, second);
  assert.notEqual(forgotten, first);
});
