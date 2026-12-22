import { randomUUID } from "node:crypto";
import {
  agentBlock,
  connection,
  flowInput,
  workerAtWork,
} from "../../../apps/backend/test/support/scenarios.ts";
import { ending, toEnding } from "../../../apps/backend/test/support/subflow.ts";
import { saveFlow } from "../../../scripts/dev/seed-flows.ts";
import { demoStart, requireSuccess } from "../../../scripts/dev/seed-support.ts";
import type { Host } from "./host.ts";

export function stripOverflowFixture(host: Host) {
  const runs = new Set<string>();
  return {
    actions: {
      async create() {
        const key = `strip-overflow-857-${randomUUID()}`;
        const ids = [
          "worker",
          "end",
          ...Array.from({ length: 22 }, (_, index) => `step-${index + 2}`),
        ];
        const flow = await saveFlow(host.factory, key, {
          flowInput: flowInput(ids[0]!),
          blocks: ids.map((id, index) =>
            agentBlock(
              id,
              index === 0
                ? "A deliberately long current step label that must truncate before folding dots"
                : `Step ${index}`,
              host.world.agents.worker,
              { x: 300 + index * 300, y: 100 },
            ),
          ),
          connections: [
            ...ids.slice(0, -1).map((id, index) => connection(id, "review", ids[index + 1]!)),
            toEnding(ids.at(-1)!, "review", "done"),
          ],
          finish: {
            position: { x: 7800, y: 100 },
            endings: [ending("done", "Done")],
          },
        });
        const start = await demoStart(
          host.context,
          flow,
          key,
          `UI · Strip overflow 857 · ${key}`,
          "Check the long sidebar strip.",
          undefined,
          { titlePrefix: "", keyNamespace: key },
        );
        const { runId: id } = await workerAtWork(host.context, start);
        runs.add(id);
        return { id };
      },
    },
    async reset() {
      for (const id of runs) requireSuccess(await host.factory.archiveRun(id));
      runs.clear();
    },
  };
}
