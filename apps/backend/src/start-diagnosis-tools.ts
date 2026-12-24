import type { CallToolResult, Tool } from "@modelcontextprotocol/server";
import type {
  FactoryOperations,
  ReportingInstallation,
  Result,
  T3Connection,
  ValidationIssue,
} from "@agent-easel/contracts";
import { textResult, toolArguments } from "./authoring-tools.ts";

export type StartDiagnosisOperations = Pick<
  FactoryOperations,
  "getConnection" | "recheckConnection" | "getReportingInstallations" | "installReporting"
> & { checkStart(projectId: string, flowId: string): Promise<Result<undefined>> };

const POINT_IN_TIME =
  "This is a point-in-time check of the current state. AgentEasel's Start revalidates every blocker when it runs, so ready now does not promise that a later Start is accepted.";
const FRESH_SESSION =
  "A harness session keeps the tools and skills it loaded at start: after installing or repairing reporting, open a new agent session before relying on it.";

export const startDiagnosisTools: Tool[] = [
  {
    name: "factory_check_start",
    description: `Local inspect-only Start preflight refreshes T3 Code and Projects. Checks ownership, capabilities, readiness, Agent settings, reporting and worktree prerequisites, excluding prompt, images and completed issues. Start rechecks. For reporting blockers list installations, repair only on user instruction, then recheck.`,
    inputSchema: {
      type: "object",
      properties: {
        projectId: {
          type: "string",
          minLength: 1,
          description: "Project id.",
        },
        flowId: {
          type: "string",
          minLength: 1,
          description: "Global or this Project's saved Flow.",
        },
      },
      required: ["projectId", "flowId"],
      additionalProperties: false,
    },
  },
  {
    name: "factory_get_t3_connection",
    description: `Local inspect-only T3 Code status, approval and contract diagnostics. Recheck contacts T3 Code without starting authorization. Credentials, OAuth and clients stay in Settings. Verify readiness via factory_check_start.`,
    inputSchema: {
      type: "object",
      properties: {
        recheck: {
          type: "boolean",
          description: "Contact T3 Code now (default cached).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "factory_list_reporting_installations",
    description: `Read local harness configs for targets, status and install/repair actions. Conflicts, inaccessible homes, unsupported providers and remote hosts need manual attention. Start rechecks.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "factory_install_reporting",
    description: `Only on user instruction after factory_check_start. Writes factory-runtime config and skills for listed install/repair target. Unknown, installed or manual-fix targets refused. Credentials, OAuth and clients unchanged. Open fresh session and repeat factory_check_start.`,
    inputSchema: {
      type: "object",
      properties: {
        targetId: {
          type: "string",
          minLength: 1,
          description: "Listed installation target id.",
        },
      },
      required: ["targetId"],
      additionalProperties: false,
    },
  },
];

const validation = (path: string, message: string, next: string): CallToolResult =>
  textResult(true, {
    code: "validation",
    message,
    issues: [{ code: "invalid_argument", path, message }],
    next,
  });

const unsupportedArguments = (args: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(args).some((key) => !allowed.includes(key))
    ? validation(
        "arguments",
        `Send only ${allowed.join(", ") || "no arguments"}.`,
        "Call the tool again with its documented arguments.",
      )
    : undefined;

const failedNext = "Recheck the AgentEasel backend, then call the tool again.";

function failedResult(error: {
  code: string;
  message: string;
  issues: readonly ValidationIssue[];
}) {
  return textResult(true, {
    code: error.code,
    message: error.message,
    issues: error.issues,
    next: failedNext,
  });
}

function connectionNext(connection: T3Connection) {
  switch (connection.state) {
    case "ready":
      return "Connected does not prove Project, provider, model or reporting readiness. Call factory_check_start for a Project and Flow.";
    case "authorization-required":
      return "The user chooses Authorize in Settings → T3 Code connection and approves T3 Code access on the AgentEasel host; no tool here authorizes it. Recheck after they have.";
    case "incompatible":
      return "T3 Code's MCP protocol or contract is unsupported. The user can update T3 Code, then recheck.";
    case "unavailable":
      return "Check that T3 Code is running on the AgentEasel host and the saved address is right in Settings → T3 Code connection, then recheck.";
  }
}

async function getT3Connection(factory: StartDiagnosisOperations, args: Record<string, unknown>) {
  const refused = unsupportedArguments(args, ["recheck"]);
  if (refused) return refused;
  const { recheck } = args;
  if (recheck !== undefined && typeof recheck !== "boolean")
    return validation("recheck", "recheck must be true or false.", "Send a boolean or omit it.");
  const read = recheck ? await factory.recheckConnection() : await factory.getConnection();
  if (!read.ok) return failedResult(read.error);
  const connection = read.value;
  return textResult(false, {
    rechecked: recheck === true,
    state: connection.state,
    explanation: connection.explanation,
    endpoint: connection.endpoint,
    checkedAt: connection.checkedAt,
    authorizationPending: connection.authorizationPending,
    serverVersion: connection.contract?.serverVersion ?? null,
    problems: connection.contract?.problems ?? [],
    next: connectionNext(connection),
    note: POINT_IN_TIME,
  });
}

const REPORTING_CODES = ["reporting_installation", "harness_unsupported"];

async function checkStart(factory: StartDiagnosisOperations, args: Record<string, unknown>) {
  const refused = unsupportedArguments(args, ["projectId", "flowId"]);
  if (refused) return refused;
  const { projectId, flowId } = args;
  if (typeof projectId !== "string" || !projectId.trim())
    return validation("projectId", "Send a Project id.", "Find one with factory_list_projects.");
  if (typeof flowId !== "string" || !flowId.trim())
    return validation("flowId", "Send a saved Flow id.", "Find one with factory_list_flows.");
  const checked = await factory.checkStart(projectId, flowId);
  if (!checked.ok && !["validation", "not_found"].includes(checked.error.code))
    return failedResult(checked.error);
  const connection = await factory.getConnection();
  const connectionState = connection.ok
    ? {
        state: connection.value.state,
        explanation: connection.value.explanation,
        checkedAt: connection.value.checkedAt,
      }
    : null;
  if (checked.ok)
    return textResult(false, {
      status: "ready",
      blockers: [],
      connection: connectionState,
      next: "Nothing blocks Start now. Starting is the user's decision: factory_start_run needs their confirmed Project, Flow and prompt.",
      note: POINT_IN_TIME,
    });
  const { message, issues } = checked.error;
  const blockers = issues.length
    ? issues.map(({ code, path, message }) => ({ code, path, message }))
    : [{ code: checked.error.code, path: "", message }];
  const reporting = blockers.some((blocker) =>
    REPORTING_CODES.some((code) => blocker.code.startsWith(code)),
  );
  return textResult(false, {
    status: "blocked",
    message,
    blockers,
    connection: connectionState,
    next: reporting
      ? "A reporting blocker: call factory_list_reporting_installations. Install or repair the target only when the user asks, then call factory_check_start again; an unsupported provider is changed in Studio → Agents."
      : "Explain the blockers to the user. Changing definitions, Projects or T3 Code setup is their decision; use factory_get_t3_connection with recheck for a connection blocker, then call factory_check_start again.",
    note: POINT_IN_TIME,
  });
}

const offeredAction = (target: ReportingInstallation) =>
  target.actions.install ? "install" : target.actions.repair ? "repair" : "none";

function installationView(target: ReportingInstallation) {
  const action = offeredAction(target);
  return {
    id: target.id,
    kind: target.kind,
    provider: target.provider,
    instances: target.instances,
    path: target.path,
    skillsPath: target.skillsPath,
    status: target.status,
    message: target.message,
    launchSkill: target.launchSkill,
    runtimeEvidence: target.runtimeEvidence,
    action,
    next:
      action === "none"
        ? "No install or repair is offered here. Read message; the user fixes what it names, for example in Settings → Agent reporting."
        : `Only on the user's instruction, call factory_install_reporting({targetId}) to ${action} this target. ${FRESH_SESSION}`,
  };
}

async function listReportingInstallations(
  factory: StartDiagnosisOperations,
  args: Record<string, unknown>,
) {
  const refused = unsupportedArguments(args, []);
  if (refused) return refused;
  const listed = await factory.getReportingInstallations();
  if (!listed.ok) return failedResult(listed.error);
  return textResult(false, {
    installations: listed.value.map(installationView),
    note: POINT_IN_TIME,
  });
}

async function installReporting(factory: StartDiagnosisOperations, args: Record<string, unknown>) {
  const refused = unsupportedArguments(args, ["targetId"]);
  if (refused) return refused;
  const { targetId } = args;
  if (typeof targetId !== "string" || !targetId)
    return validation(
      "targetId",
      "Send a target id.",
      "Take one from factory_list_reporting_installations.",
    );
  const listed = await factory.getReportingInstallations();
  if (!listed.ok) return failedResult(listed.error);
  const target = listed.value.find((candidate) => candidate.id === targetId);
  if (!target)
    return validation(
      "targetId",
      "This target is not listed. Nothing was written.",
      "Take a current id from factory_list_reporting_installations.",
    );
  if (offeredAction(target) === "none")
    return validation(
      "targetId",
      `Nothing to install or repair here. Nothing was written. ${target.message}`,
      "Read the target's message; a manual fix is the user's decision.",
    );
  const installed = await factory.installReporting({ targetId });
  if (!installed.ok)
    return textResult(true, {
      code: installed.error.code,
      message: installed.error.message,
      issues: installed.error.issues,
      next: "Read the message; the user fixes the target's configuration or permissions. Then list the targets again.",
    });
  return textResult(false, {
    installation: installationView(installed.value),
    next: `${FRESH_SESSION} Then call factory_check_start again for the Project and Flow.`,
  });
}

const diagnosisCalls: Record<
  string,
  (factory: StartDiagnosisOperations, args: Record<string, unknown>) => Promise<CallToolResult>
> = {
  factory_check_start: checkStart,
  factory_get_t3_connection: getT3Connection,
  factory_list_reporting_installations: listReportingInstallations,
  factory_install_reporting: installReporting,
};

export async function callStartDiagnosisTool(
  factory: StartDiagnosisOperations,
  name: string,
  args: unknown,
): Promise<CallToolResult | undefined> {
  if (!Object.hasOwn(diagnosisCalls, name)) return undefined;
  try {
    return await diagnosisCalls[name]!(factory, toolArguments(args));
  } catch {
    return textResult(true, {
      code: "internal",
      message: "AgentEasel could not complete this call.",
      issues: [],
      next:
        name === "factory_install_reporting"
          ? "The outcome is unknown. List the reporting targets again to see what was written."
          : failedNext,
    });
  }
}
