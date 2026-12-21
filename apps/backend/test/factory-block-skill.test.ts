import { expect, it } from "@effect/vitest";
import { FACTORY_BLOCK_SKILL } from "../src/factory-block-skill.ts";

it("fits the Worker skill's 3,500-byte installation budget", () => {
  // Arrange
  const budget = 3500;

  // Act
  const bytes = Buffer.byteLength(FACTORY_BLOCK_SKILL, "utf8");

  // Assert
  expect(bytes).toBeLessThanOrEqual(budget);
});

it.for([
  {
    rule: "read at visit boundaries or when uncertain and reuse known snapshots",
    phrases: [
      /visit's state.*reason.*inputs.*exits.*allowed reports.*factory_get_block/,
      /factory_get_block.*first visits.*revisits.*new Continuation Block ids.*Request report.*compaction.*state is uncertain/,
      /reuse the current visit snapshot.*routine replies.*delegated completions.*CI or review notifications.*background wakeups.*state is known/i,
    ],
  },
  {
    rule: "use the task's Block id and switch ids for Continuations",
    phrases: [
      /every AgentEasel tool call.*blockId.*Factory Block id:.*started this task/,
      /across visits.*switch ids.*Continuation/i,
      /only this thread's agent calls.*subagents return work to you without the Block id/i,
      /Continuation prompt.*continuation/,
      /Continuations have no exit.*response as the message/,
    ],
  },
  {
    rule: "keep working current until the task is complete",
    phrases: [
      /except on Request report.*before work if this visit has no `working` report or you reopen it/i,
      /to: "working".*message.*no exit.*current across turns.*replacing/,
      /to: "finished".*only when complete.*listed exit.*result message/,
      /keep.*working.*current.*open questions.*CI, review, delegated or background work/i,
      /watch or notification for outside work/,
      /no `waiting` report.*end with questions.*no later call/i,
    ],
  },
  {
    rule: "replace the current result with a later correction",
    phrases: [
      /latest report is current.*latest .*finished.*is this visit's result.*correct it.*finished.*later turn/i,
      /before handoff only the newest result goes forward/i,
      /after handoff the same exit updates the result only/i,
      /changed exit.*starts its next Blocks.*earlier Blocks keep running/,
      /change exits only if the outcome changed/i,
      /result message and thread link.*outcome.*exit rationale.*review results.*paths.*branches.*SHAs.*PR URLs.*required feedback/,
    ],
  },
  {
    rule: "claim tracker issues when taking them",
    phrases: [
      /claim each tracker issue when you take it.*repository tracker document/i,
      /remove the ready label from Run start data.*factory:ready.*add the documented in-progress label.*factory:in-progress.*older claim operations/i,
      /skip if no document or claim operation exists/i,
    ],
  },
  {
    rule: "read wider context and images on demand",
    phrases: [
      /Run input, triggering result and feedback/,
      /factory_get_run` only for wider context.*visit inputs/,
      /\[Image N: name\].*imageId.*inputs\.images.*factory_get_run_image.*on demand/,
      /on image failure continue or report the blocker/i,
    ],
  },
  {
    rule: "assess existing work on Request report",
    phrases: [
      /Factory Request report.*read the Block and check existing work/,
      /working.*open work or questions.*finished.*if complete.*assess only/i,
    ],
  },
  {
    rule: "stop after non-recording terminal replies",
    phrases: [
      /automatic settlement accepts reports and reactivates the Run/i,
      /RUN_SETTLING.*RUN_SETTLED.*RUN_ARCHIVED.*INVOCATION_CLOSED.*record nothing.*stop work and end the turn/i,
    ],
  },
  {
    rule: "follow rejection guidance and retry ambiguous delivery identically",
    phrases: [
      /rejection follow.*reason.*next.*if state is uncertain, read the Block before retrying/i,
      /ECONNREFUSED.*disconnected factory-runtime.*reconnect/,
      /disconnect.*RUNTIME_UNAVAILABLE.*no reply.*retry with identical Block id and arguments/,
      /await the same acknowledgement/i,
      /reporting still fails.*report and error in chat.*end the turn/,
    ],
  },
])("the Worker skill says to $rule", ({ phrases }) => {
  // Arrange
  const skill = FACTORY_BLOCK_SKILL;

  // Act
  const missing = phrases.filter((phrase) => !phrase.test(skill));

  // Assert
  expect(missing).toEqual([]);
});
