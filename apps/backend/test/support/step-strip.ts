import type { RunDetail, RunStepSummary } from "@agent-easel/contracts";
import type { AgentEasel } from "../../src/index.ts";
import { T3Failure } from "../../src/t3/connection.ts";
import {
  agentBlock,
  blockExit,
  connection,
  flowInput,
  humanStep,
  joinBlock,
  JOIN_OUTPUT,
  nextSend,
  observeFor,
  reach,
  resultReported,
  sentTurnBegins,
  workerHandle,
  type ScenarioWorld,
  type WorkerHandle,
} from "./scenarios.ts";
import { doneFlow, ending, savedFlow, subflowBlock, toEnding } from "./subflow.ts";

type Factory = Pick<AgentEasel, "createFlow">;

const approve = blockExit("approve", "Approve", "The change is ready to merge");
const design = blockExit("design", "Design", "The idea needs a design first");

export async function ideaToMergeFlow(f: Factory, agentId: string) {
  const child = await savedFlow(f, {
    name: "Spec to merge",
    graph: {
      flowInput: flowInput("code-reviewer"),
      blocks: [agentBlock("code-reviewer", "Code Reviewer", agentId, undefined, [], [approve])],
      connections: [
        connection("code-reviewer", "done", "code-reviewer"),
        toEnding("code-reviewer", "approve", "merged"),
      ],
      finish: { position: { x: 400, y: 0 }, endings: [ending("merged", "Merged")] },
    },
  });
  return savedFlow(f, {
    name: "Idea to merge",
    graph: {
      flowInput: flowInput("griller"),
      blocks: [
        agentBlock("griller", "Griller", agentId, undefined, [], [design]),
        agentBlock("designer", "Designer", agentId),
        agentBlock("spec", "Spec", agentId),
        agentBlock("tickets", "Tickets", agentId),
        subflowBlock("spec-to-merge", "Spec to merge", child.id),
      ],
      connections: [
        connection("griller", "design", "designer"),
        connection("griller", "done", "spec"),
        connection("designer", "done", "spec"),
        connection("spec", "done", "tickets"),
        connection("tickets", "done", "spec-to-merge"),
        toEnding("spec-to-merge", "merged", "merged"),
      ],
      finish: { position: { x: 900, y: 0 }, endings: [ending("merged", "Merged")] },
    },
  });
}

export async function nestedSubflowFlow(f: Factory, agentId: string) {
  const leaf = await doneFlow(f, "Leaf", agentBlock("work", "Work", agentId));
  const middle = await doneFlow(f, "Middle", subflowBlock("review-stage", "Review stage", leaf.id));
  return doneFlow(f, "Outer", subflowBlock("outer", "Outer stage", middle.id));
}

const skip = blockExit("skip", "Skip", "Nothing to add");

export async function joinInsideSubflowFlow(f: Factory, agentId: string) {
  const child = await savedFlow(f, {
    name: "Build and check",
    graph: {
      flowInput: flowInput("builder", "checker"),
      blocks: [
        agentBlock("builder", "Builder", agentId),
        agentBlock("checker", "Checker", agentId, undefined, [], [skip]),
        joinBlock("merge", "Merge"),
      ],
      connections: [
        connection("builder", "done", "merge"),
        connection("checker", "done", "merge"),
        toEnding("merge", JOIN_OUTPUT, "done"),
      ],
      finish: { position: { x: 400, y: 0 }, endings: [ending("done", "Done")] },
    },
  });
  return doneFlow(f, "Joined stage", subflowBlock("stage", "Stage", child.id));
}

export function skippableEndingFlow(f: Factory, agentId: string) {
  return doneFlow(
    f,
    "Skippable",
    agentBlock("worker", "Entry worker", agentId, undefined, [], [skip]),
  );
}

export async function refusedBesideFlow(f: Factory, agentId: string, beside: "review" | "later") {
  const besideBlock =
    beside === "review" ? humanStep("review", "Review") : agentBlock("later", "Later", agentId);
  const child = await savedFlow(f, {
    name: "Refused beside",
    graph: {
      flowInput: flowInput("draft"),
      blocks: [
        agentBlock("draft", "Draft", agentId),
        agentBlock("broken", "Broken", agentId),
        besideBlock,
      ],
      connections: [
        connection("draft", "done", "broken"),
        connection("draft", "done", beside),
        toEnding("broken", "done", "done"),
      ],
      finish: { position: { x: 600, y: 0 }, endings: [ending("done", "Done")] },
    },
  });
  return doneFlow(f, "Placed refused beside", subflowBlock("stage", "Stage", child.id));
}

export function launchRefusedFor(world: ScenarioWorld, name: string) {
  world.t3.threads.beforeLaunch = async ({ title }) => {
    if (title.includes(` ${name} · `))
      throw new T3Failure("refused", "T3 Code rejected the worker launch");
  };
}

const launchedNamed = (run: RunDetail, name: string) =>
  run.blocks.find((block) => block.name === name && block.threadId && block.executionId);

export function namedWorkerLaunched(world: ScenarioWorld, runId: string, name: string) {
  return reach(`${name} worker launched`, async () => {
    const run = await observeFor(`observe the ${name} worker`, world, runId, (detail) =>
      Boolean(launchedNamed(detail, name)),
    );
    const worker = workerHandle(world, run, launchedNamed(run, name)!.blockId);
    await world.t3.threads.recordLaunchedThread(worker.threadId);
    return worker;
  });
}

export function handedOnThrough(world: ScenarioWorld, runId: string, names: readonly string[]) {
  return reach(`handed on through ${names.join(", ")}`, async () => {
    let worker = await namedWorkerLaunched(world, runId, names[0]!);
    for (const next of names.slice(1)) {
      await resultReported(world, worker);
      worker = await namedWorkerLaunched(world, runId, next);
    }
    return worker;
  });
}

export function revisitedTimes(world: ScenarioWorld, worker: WorkerHandle, times: number) {
  return reach(`revisited ${times} times`, async () => {
    world.t3.threads.busyAgainOnSend(worker.threadId);
    let turn = worker;
    for (let visit = 2; visit <= times + 1; visit++) {
      const sent = nextSend(world);
      await resultReported(world, turn, { message: `Review ${visit - 1}.` });
      await observeFor(
        "observe the revisit",
        world,
        worker.runId,
        (run) =>
          run.activations.filter((activation) => activation.blockId === worker.flowBlockId)
            .length === visit,
      );
      await sent;
      turn = sentTurnBegins(world, turn);
    }
    return turn;
  });
}

const DENSE_STATES = [
  "finished",
  "finished",
  "stopped",
  "finished",
  "problem",
  "needsInput",
  "working",
  "working",
  "waiting",
  "notReached",
  "notReached",
  "notReached",
  "notReached",
  "notReached",
] as const;

export function denseStepSummary(listed: RunStepSummary): RunStepSummary {
  const steps = listed.items.map((item, index) => ({
    blockId: item.blockId,
    name: item.name,
    state: DENSE_STATES[index] ?? "notReached",
    visits: 12,
    ...(index >= 4 && index <= 8
      ? { inner: { path: ["Spec to merge", "Security Reviewer"], visits: 12 }, queued: 3 }
      : {}),
  }));
  const join = {
    blockId: listed.items[7]!.blockId,
    name: "Merge reviews",
    state: "joinWaiting" as const,
    arrived: 1,
    expected: 2,
  };
  return {
    items: [...steps.slice(0, 8), join, ...steps.slice(8)],
    end: { state: "settledManually" },
    attentionOwner: { index: 4, state: "needsInput" },
  };
}
