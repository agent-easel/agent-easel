import { CONDITION_ARRIVAL_PAGE_DEFAULT, CONDITION_ARRIVAL_PAGE_MAX } from "@agent-easel/contracts";
import { SUCCESS_CODES, type RuntimeReply } from "./runtime-types.ts";

const REJECTIONS: Readonly<Record<string, readonly [string, string]>> = {
  UNKNOWN_BLOCK: [
    "No Factory Block has this Block id.",
    "Copy the Block id exactly from the Factory Block id line of this thread's latest Factory message. Only the Block's own worker reports; do not repeat the task.",
  ],
  BLOCK_ID_REQUIRED: [
    "Factory tools need the Block id to know which Block you are working on.",
    "Pass blockId from the Factory Block id line of this thread's latest Factory message.",
  ],
  INVALID_RUN_REFERENCE: [
    "The optional Run reference must be a non-empty string.",
    "Use your Block's Run id or its number as EASEL-12, or omit run.",
  ],
  RUN_REFERENCE_MISMATCH: [
    "This reference does not name your Block's Run.",
    "Use your Block's Run id or its number as EASEL-12, or omit run.",
  ],
  IMAGE_ID_REQUIRED: [
    "Factory needs an image id to read a Run image.",
    "Pass an imageId from factory_get_block inputs.images.",
  ],
  UNKNOWN_IMAGE: [
    "This image id is not in the Block's Run input.",
    "Pass an imageId from factory_get_block inputs.images.",
  ],
  IMAGE_UNAVAILABLE: [
    "The stored image bytes are missing or corrupt. Factory cannot provide this image.",
    "Continue without it or explain the blocker in your normal reporting; do not repeat the task.",
  ],
  IMAGE_READ_FAILED: [
    "A transient failure prevented Factory from reading this image.",
    "Retry the same factory_get_run_image call.",
  ],
  CONDITION_BLOCK_ID_REQUIRED: [
    "Factory needs the Condition's block id to read its arrivals.",
    "Pass conditionBlockId from the conditions factory_get_run lists.",
  ],
  UNKNOWN_CONDITION: [
    "Your Block's Run has no Condition with this block id.",
    "Pass conditionBlockId from the conditions factory_get_run lists.",
  ],
  INVALID_LIMIT: [
    `limit must be a whole number from 1 to ${CONDITION_ARRIVAL_PAGE_MAX}.`,
    `Omit limit for ${CONDITION_ARRIVAL_PAGE_DEFAULT} arrivals per page, or pass a whole number from 1 to ${CONDITION_ARRIVAL_PAGE_MAX}.`,
  ],
  INVALID_CURSOR: [
    "This cursor does not continue this Condition's arrivals in your Block's Run.",
    "Omit cursor to read the first page again, then pass only the nextCursor it returns.",
  ],
  JOIN_BLOCK_ID_REQUIRED: [
    "Factory needs the Join's block id to read its sources.",
    "Pass joinBlockId from the joins factory_get_run lists.",
  ],
  UNKNOWN_JOIN: [
    "Your Block's Run has no Join with this block id.",
    "Pass joinBlockId from the joins factory_get_run lists.",
  ],
  UNKNOWN_SUBFLOW: [
    "Your Block’s Run has no Subflow placement with this id.",
    "Pass placementBlockId from factory_get_run or a parent invocation’s Blocks.",
  ],
  INVALID_SUBFLOW_CURSOR: [
    "This cursor belongs to a different Subflow placement or backend lifetime.",
    "Omit cursor to read the first page again.",
  ],
  INVALID_SUBFLOW_LIMIT: [
    "limit must be a whole number from 1 to 100.",
    "Omit limit for 50 invocations per page.",
  ],
  INVALID_ARGUMENT: [
    "The call has an unexpected argument or argument type.",
    "Read the tool's input schema and send only its documented arguments.",
  ],
  INVALID_EXIT: [
    "The selected exit does not identify exactly one captured Block exit.",
    "Use factory_get_block to read the allowed exits, then correct the report without repeating the task.",
  ],
  WAITING_RETIRED: [
    "Factory no longer accepts waiting reports: questions to the user need no report.",
    "Keep your questions as the final chat message of this turn and end it. If this visit has no working report yet, report working once; report finished only when the task is complete. Do not repeat the task.",
  ],
  EXIT_NOT_ALLOWED: [
    "Only a finished report selects an exit; a working report cannot.",
    "Remove the exit. Report finished with an exit only when the task is complete.",
  ],
  MESSAGE_REQUIRED: ["A working report needs a message.", "Say what you are doing or waiting on."],
  FEEDBACK_REQUIRED: [
    "The selected exit requires a message.",
    "Add the result message without repeating the task.",
  ],
};

/** Static explanations only: never echo model arguments, native payloads or credentials. */
export function reportDiagnostic(reply: RuntimeReply): RuntimeReply {
  if (SUCCESS_CODES.includes(reply.code)) return reply;
  const [reason, next] = REJECTIONS[reply.code] ?? [
    "Factory could not record this report.",
    "Read your Block with factory_get_block before reporting again. Do not repeat the task.",
  ];
  return { ...reply, reason, next };
}
