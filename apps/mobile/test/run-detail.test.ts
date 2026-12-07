import assert from "node:assert/strict";
import { test } from "node:test";
import {
  runOperations,
  type OperationDefinition,
  type OperationOutput,
  type OperationParameterValues,
  type RunDetail,
  type SubflowInvocationPage,
} from "@agent-easel/contracts";
import type { ProgressRow } from "@agent-easel/domain-validation";
import { RUN_REFRESH_MS } from "../src/runs/refresh.ts";
import {
  PagedRunDetailReader,
  RunDetailStore,
  progressRows,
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
  return { store: new RunDetailStore({ runId: "run", reader }), state };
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
    store: new RunDetailStore({ runId: "run", reader, now: () => clock.at }),
  };
};

await test("opening a Run reads it and every page of its Subflow placements", async () => {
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
  const bundle = await new PagedRunDetailReader(call).read("run");

  // Assert
  assert.deepEqual([...bundle.invocations.keys()], ["inv-1", "inv-2", "inv-3"]);
  assert.ok(seen.includes("listSubflowInvocations:run,sub,,"));
  assert.ok(seen.includes("listSubflowInvocations:run,sub,,cursor-2"));
});

await test("opening a Subflow reads its ancestors and the placements inside it", async () => {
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
  const bundle = await new PagedRunDetailReader(call).read("run", ["inv-2"]);

  // Assert
  assert.deepEqual([...bundle.invocations.keys()], ["inv-0", "inv-2", "inv-1", "inv-9"]);
  assert.ok(seen.includes("listSubflowInvocations:run,inner,,"));
});

await test("a Subflow scope shows its own visits and the Subflow placed inside it", async () => {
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
  const bundle = await new PagedRunDetailReader(call).read("run", ["inv-2"]);

  // Act
  const rows = progressRows(bundle, ["inv-2"]);

  // Assert
  assert.deepEqual(rowStates(rows), ["Reviewer:finished", "Nested reviewer:working"]);
});

await test("the last result of a Subflow visit is its own Result", async () => {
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
  const bundle = await new PagedRunDetailReader(call).read("run", ["inv-2"]);

  // Act
  const scope = runScope(bundle, ["inv-2"]);

  // Assert
  assert.equal(scope.result?.endingName, "Approved");
  assert.equal(scope.input, "Review the change");
});

await test("the detail store reads every open scope together and survives a failed refresh", async () => {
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
  assert.equal(store.getSnapshot().refreshing, false);
});

await test("an open Run detail reads again once its interval has passed", async () => {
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

await test("a refresh inside the interval asks the server once", async () => {
  // Arrange
  const { counted, store } = countingStore(detailRun());
  store.open("detail", []);
  await store.refresh(true);

  // Act
  await store.refresh();
  await store.refresh();

  // Assert
  assert.equal(counted.reads, 1);
});
