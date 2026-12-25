import type { Screen } from "e2e";
import type { ConditionRule } from "../../packages/contracts/src/index.ts";
import { arrivalRule, readFlow, saveFlowElsewhere, saveSingleAgentFlow } from "./flows.ts";
import type { StudioFixtures } from "./studio.ts";

/**
 * Saves a Flow whose Coder (block `worker`, a Runtime worker with one exit, `done`) reaches
 * Condition Escalate with `rules`; each listed wire leaves an Escalate output for Coder or for
 * Human step Review.
 */
export async function saveConditionFlow(
  baseUrl: string | undefined,
  name: string,
  rules: readonly ConditionRule[],
  wired: readonly (readonly [exitId: string, targetBlockId: "worker" | "review"])[],
) {
  const id = await saveSingleAgentFlow(baseUrl, name, "Runtime worker", {
    id: "worker",
    name: "Coder",
    x: 320,
    y: 60,
  });
  const flow = await readFlow(baseUrl, id);
  await saveFlowElsewhere(baseUrl, flow, {
    graph: {
      ...flow.graph,
      blocks: [
        ...flow.graph.blocks,
        {
          id: "escalate",
          kind: "condition",
          name: "Escalate",
          position: { x: 680, y: 60 },
          rules,
          otherwise: { id: "otherwise" },
        },
        { id: "review", kind: "human", name: "Review", position: { x: 1040, y: 60 } },
      ],
      connections: [
        { sourceBlockId: "worker", exitId: "done", targetBlockId: "escalate" },
        ...wired.map(([exitId, targetBlockId]) => ({
          sourceBlockId: "escalate",
          exitId,
          targetBlockId,
        })),
      ],
    },
  });
  return id;
}

export async function saveRulesElsewhere(
  baseUrl: string | undefined,
  flowId: string,
  rules: readonly ConditionRule[],
) {
  const flow = await readFlow(baseUrl, flowId);
  const blocks = flow.graph.blocks.map((block) =>
    block.kind === "condition" ? { ...block, rules } : block,
  );
  await saveFlowElsewhere(baseUrl, flow, { graph: { ...flow.graph, blocks } });
}

export async function chooseInCheck(screen: Screen, menu: string, option: string) {
  await screen.getByRole("combobox", new RegExp(`^${menu}: `)).tap();
  await screen.getByRole("option", option, { exact: true }).tap();
}

export async function addArrivalRule(
  screen: Screen,
  position: number,
  name: string,
  number: string,
) {
  await screen.getByRole("button", "Add rule").tap();
  await screen.getByLabel(`Rule ${position} output name`).fill(name);
  await chooseInCheck(screen, `Rule ${position} check 1`, "Arrival number");
  await screen.getByLabel(`Rule ${position} check 1 arrival number`).fill(number);
}

/** A saved Flow whose Condition Escalate has one rule, from arrival 3, is open with Escalate selected. */
export async function openOneRuleCondition({ app, screen, browser }: StudioFixtures, name: string) {
  await browser.setViewport({ width: 1920, height: 1000 });
  const flowId = await saveConditionFlow(
    app.baseUrl,
    name,
    [arrivalRule("human", "Human", 3)],
    [["human", "review"]],
  );
  await app.open(`/studio/flows/${flowId}`);
  await screen.getByRole("button", "Condition Escalate").tap();
  return flowId;
}
