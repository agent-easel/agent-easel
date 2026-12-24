import type { CallToolResult } from "@modelcontextprotocol/server";

type Fields = Record<string, unknown>;
type View = (reply: Fields, args: Fields) => unknown;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});
const listOf = (value: unknown): Fields[] => (Array.isArray(value) ? (value as Fields[]) : []);

const isAbsent = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === false ||
  value === 0 ||
  (Array.isArray(value) && value.length === 0);

const isWholeText = (value: Fields) =>
  typeof value.text === "string" && value.truncated === false && "length" in value;

function present(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(present);
  if (!isFields(value)) return value;
  if (isWholeText(value)) return value.text;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, field]) =>
      isAbsent(field) ? [] : [[key, present(field)]],
    ),
  );
}

const picked = (value: Fields, keys: readonly string[]): Fields =>
  Object.fromEntries(keys.flatMap((key) => (key in value ? [[key, value[key]]] : [])));

const without = (value: Fields, keys: readonly string[]): Fields =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));

function withShortLinks(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withShortLinks);
  if (!isFields(value)) return value;
  if (typeof value.url === "string" && typeof value.label === "string" && isFields(value.target))
    return value.target.kind === "flow-block" ? value : { label: value.label, url: value.url };
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [key, withShortLinks(field)]),
  );
}

const acknowledgement: View = (reply) =>
  reply.code === "ACCEPTED" ? picked(reply, ["code", "state", "next"]) : reply;

function blockExits(exits: readonly Fields[]) {
  const named = (name: unknown) =>
    name !== "" && exits.filter((exit) => exit.name === name || exit.id === name).length === 1;
  return exits.map((exit) => {
    const { id, description, endings, ...rest } = exit;
    return {
      ...(named(exit.name) ? {} : { id }),
      ...rest,
      ...(description === "" ? {} : { description }),
      ...(isAbsent(endings)
        ? {}
        : { endings: listOf(endings).map((ending) => without(ending, ["id"])) }),
    };
  });
}

const OMITTED =
  "Sent to this thread before: the link, incoming message, Revisit instruction, Run input and exit descriptions. If you do not have them, call again with full: true.";

const blockReply: View = (reply, args) => {
  if (reply.code !== "BLOCK") return reply;
  const { inputsInThread, exits, inputs, ...rest } = reply;
  const block = "link" in rest ? without(rest, ["runId", "blockId", "invocationId"]) : rest;
  const visitExits = blockExits(listOf(exits));
  if (inputsInThread !== true || args.full === true)
    return {
      ...block,
      exits: visitExits,
      inputs: {
        ...fieldsOf(inputs),
        results: listOf(fieldsOf(inputs).results).map((result) =>
          without(result, ["reportId", "blockId"]),
        ),
      },
    };
  return {
    ...without(block, [
      "runId",
      "blockId",
      "invocationId",
      "link",
      "revisitInstruction",
      "revisitRule",
    ]),
    exits: visitExits.map((exit) => without(exit, ["description", "endings"])),
    inputs: {
      images: fieldsOf(inputs).images,
      results: listOf(fieldsOf(inputs).results).map((result) =>
        without(result, ["reportId", "blockId", "message"]),
      ),
    },
    omitted: OMITTED,
  };
};

const runReply: View = (reply) => present(reply);

const numbered = (run: Fields) => without(run, typeof run.number === "number" ? ["id"] : []);

const runList: View = (reply) => {
  const keys = new Map<unknown, string>();
  const projects: Fields = {};
  const runs = listOf(reply.runs).map((run) => {
    const project = fieldsOf(run.project);
    const key = keys.get(project.id) ?? `P${keys.size + 1}`;
    keys.set(project.id, key);
    projects[key] = project;
    return present({
      ...without(numbered(run), ["startedAt"]),
      project: key,
    });
  });
  return { ...without(reply, isAbsent(reply.hint) ? ["hint"] : []), projects, runs };
};

const runOverview: View = ({ run, ...lists }) =>
  present({
    run: numbered(fieldsOf(run)),
    ...Object.fromEntries(Object.entries(lists).filter(([, list]) => fieldsOf(list).total !== 0)),
  });

const savedAgent: View = (reply) =>
  picked(reply, ["id", "name", "projectId", "revision", "updatedAt", "settingsStatus", "link"]);

const savedFlow: View = (reply) =>
  picked(reply, [
    "id",
    "name",
    "projectId",
    "revision",
    "workspace",
    "updatedAt",
    "readiness",
    "link",
  ]);

const flowDefinition: View = (reply) => {
  if (!isFields(reply.graph)) return reply;
  const blocks = listOf(reply.graph.blocks).map((block) =>
    without(block, [
      ...(block.revisitInstruction === "" ? ["revisitInstruction"] : []),
      ...(block.revisitContext === "keep" ? ["revisitContext"] : []),
    ]),
  );
  return { ...reply, graph: { ...reply.graph, blocks } };
};

const views: Readonly<Record<string, View>> = {
  factory_update_block: acknowledgement,
  factory_get_block: blockReply,
  factory_get_run: runReply,
  factory_list_runs: runList,
  factory_read_run: runOverview,
  factory_create_agent: savedAgent,
  factory_save_agent: savedAgent,
  factory_change_agent_owner: savedAgent,
  factory_duplicate_agent: savedAgent,
  factory_get_flow: flowDefinition,
  factory_create_flow: savedFlow,
  factory_save_flow: savedFlow,
  factory_change_flow_owner: savedFlow,
  factory_duplicate_flow: (reply, args) => ({
    ...reply,
    flow: savedFlow(fieldsOf(reply.flow), args),
  }),
};

export function compactResult(name: string, result: CallToolResult, args: unknown) {
  const [first, ...others] = result.content;
  if (result.isError || first?.type !== "text" || others.length > 0) return result;
  const reply: unknown = JSON.parse(first.text);
  const view = views[name];
  const viewed = view && isFields(reply) ? view(reply, fieldsOf(args)) : reply;
  return {
    ...result,
    content: [{ type: "text" as const, text: JSON.stringify(withShortLinks(viewed)) }],
  };
}
