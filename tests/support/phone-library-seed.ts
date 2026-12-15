import { controlledExecution } from "../../apps/backend/test/support/scenarios.ts";
import type { AgentEasel } from "../../apps/backend/src/index.ts";
import { requireSuccess } from "../../scripts/dev/seed-support.ts";

const position = { x: 0, y: 0 };

const agentBlock = (id: string, name: string, agentId: string) => ({
  id,
  name,
  kind: "agent" as const,
  position,
  agentId,
  hiddenExitIds: [] as const,
  localExits: [] as const,
  revisitInstruction: "",
  revisitContext: "keep" as const,
});

export async function seedPhoneLibrary(factory: AgentEasel) {
  const agent = requireSuccess(
    await factory.createAgent({
      name: "Library Agent",
      prompt: "Review the change.",
      execution: controlledExecution(),
      exits: [
        { id: "approved", name: "Approved", description: "", messageRequired: false },
        { id: "changes", name: "Changes", description: "", messageRequired: true },
      ],
    }),
  );
  requireSuccess(
    await factory.createFlow({
      name: "Library Flow",
      graph: {
        blocks: [
          agentBlock("left", "Left", agent.id),
          agentBlock("right", "Right", agent.id),
          { id: "join", name: "Join", kind: "join", position },
        ],
        connections: [
          { sourceBlockId: "left", exitId: "approved", targetBlockId: "join" },
          { sourceBlockId: "right", exitId: "approved", targetBlockId: "join" },
        ],
        flowInput: { position, targetBlockIds: ["left", "right"] },
      },
    }),
  );
  requireSuccess(
    await factory.createFlow({
      name: "Simple Flow",
      graph: {
        blocks: [agentBlock("one", "One", agent.id)],
        connections: [],
        flowInput: { position, targetBlockIds: ["one"] },
      },
    }),
  );
}
