import * as Effect from "effect/Effect";
import { HttpServerResponse } from "effect/http";
import type {
  agentOperations,
  chatControlOperations,
  connectionOperations,
  definitionImportOperations,
  diagnosticOperations,
  flowOperations,
  projectOperations,
  projectServerOperations,
  runOperations,
  triggerOperations,
  Result,
} from "@agent-easel/contracts";
import { RUN_IMAGE_MAX_BYTES } from "@agent-easel/domain-validation";
import type { AgentEasel } from "./open-factory.ts";
import {
  definitionBody,
  importBody,
  optionalStandardBody,
  resultResponse,
  runImageResponse,
  sendFaviconResponse,
  standardBody,
} from "./http-support.ts";
import type { RouteEntries } from "./route-table.ts";

const answer = (operation: () => Promise<Result<unknown>>, successStatus = 200) =>
  Effect.map(Effect.promise(operation), (result) => resultResponse(result, successStatus));

type ApiOperations = typeof runOperations &
  typeof connectionOperations &
  typeof projectOperations &
  typeof projectServerOperations &
  typeof flowOperations &
  typeof agentOperations &
  typeof definitionImportOperations &
  typeof chatControlOperations &
  typeof triggerOperations &
  typeof diagnosticOperations;

export function apiRoutes(factory: AgentEasel): RouteEntries<ApiOperations> {
  return {
    ...runRoutes(factory),
    ...connectionRoutes(factory),
    ...projectRoutes(factory),
    ...flowRoutes(factory),
    ...agentRoutes(factory),
    ...importRoutes(factory),
    ...chatControlRoutes(factory),
    ...triggerRoutes(factory),
    ...diagnosticRoutes(factory),
  };
}

function runRoutes(factory: AgentEasel): RouteEntries<typeof runOperations> {
  return {
    listRunNavigation: {
      handle: () => answer(() => factory.listRunNavigation()),
    },
    searchArchivedRuns: {
      handle: ({ parameters }) => answer(() => factory.searchArchivedRuns(parameters.query)),
    },
    startRun: {
      body: { bytes: 131_072, message: "Send valid Start JSON up to 128 KiB." },
      handle: ({ input }) => answer(() => factory.startRun(input), 201),
    },
    getRun: {
      handle: ({ parameters }) => answer(() => factory.getRun(parameters.id)),
    },
    listRuns: {
      handle: ({ parameters }) => answer(() => factory.listRuns(parameters.projectId)),
    },
    renameRun: {
      body: { bytes: 16_384, message: "Send valid Run title JSON." },
      handle: ({ parameters, input }) => answer(() => factory.renameRun(parameters.id, input)),
    },
    snoozeRun: {
      handle: ({ parameters }) => answer(() => factory.snoozeRun(parameters.id)),
    },
    restoreRun: {
      handle: ({ parameters }) => answer(() => factory.restoreRun(parameters.id)),
    },
    markRunWokeSeen: {
      handle: ({ parameters }) => answer(() => factory.markRunWokeSeen(parameters.id)),
    },
    settleRun: {
      body: { bytes: 4096, message: "Send the Settle options as JSON up to 4 KiB." },
      handle: ({ parameters, input }) => answer(() => factory.settleRun(parameters.id, input)),
    },
    archiveRun: {
      handle: ({ parameters }) => answer(() => factory.archiveRun(parameters.id)),
    },
    requestReport: {
      body: { bytes: 4096, message: "Send the Block id as JSON up to 4 KiB." },
      handle: ({ parameters, input }) =>
        answer(() => factory.requestReport(parameters.runId, input)),
    },
    answerHumanOccurrence: {
      body: { bytes: 131_072, message: "Send valid answer JSON up to 128 KiB." },
      handle: ({ parameters, input }) =>
        answer(() => factory.answerHumanOccurrence(parameters.id, input)),
    },
    continueWaitArrival: {
      handle: ({ parameters }) => answer(() => factory.continueWaitArrival(parameters.id)),
    },
    listSubflowInvocations: {
      handle: ({ parameters }) =>
        answer(() =>
          factory.listSubflowInvocations(
            parameters.runId,
            parameters.blockId,
            parameters.limit,
            parameters.cursor,
          ),
        ),
    },
    getSubflowInvocation: {
      handle: ({ parameters }) =>
        answer(() => factory.getSubflowInvocation(parameters.runId, parameters.invocationId)),
    },
    getRunBlockLocation: {
      handle: ({ parameters }) =>
        answer(() => factory.getRunBlockLocation(parameters.runId, parameters.blockId)),
    },
    retrySubflowStop: {
      handle: ({ parameters }) =>
        answer(() => factory.retrySubflowStop(parameters.runId, parameters.invocationId)),
    },
    listConditionArrivals: {
      handle: ({ parameters }) =>
        answer(() =>
          factory.listConditionArrivals(
            parameters.runId,
            parameters.blockId,
            parameters.limit,
            parameters.cursor,
          ),
        ),
    },
    getRunJoin: {
      handle: ({ parameters }) =>
        answer(() => factory.getRunJoin(parameters.runId, parameters.blockId)),
    },
    listAttention: {
      handle: () => answer(() => factory.listAttention()),
    },
    getRunCreationPolicy: {
      handle: () => answer(() => factory.getRunCreationPolicy()),
    },
    getRunTitleSetting: {
      handle: () => answer(() => factory.getRunTitleSetting()),
    },
    updateRunTitleSetting: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.updateRunTitleSetting(input)),
    },
    listTasks: {
      handle: ({ parameters }) => answer(() => factory.listTasks(parameters.projectId)),
    },
    updateTask: {
      body: { bytes: 16_384, message: "Send valid Task JSON." },
      handle: ({ parameters, input }) => answer(() => factory.updateTask(parameters.id, input)),
    },
    getRunImageInfo: {
      handle: ({ parameters }) => answer(() => factory.getRunImageInfo(parameters.sha256)),
    },
    stageRunImage: {
      body: { bytes: RUN_IMAGE_MAX_BYTES, message: "Send one image up to 10 MiB." },
      handle: ({ parameters, input }) =>
        answer(() => factory.stageRunImage(parameters.sha256, input)),
    },
    getRunImage: {
      protocolOptional: true,
      handle: ({ parameters, headers }) =>
        Effect.map(
          Effect.promise(() => factory.getRunImage(parameters.sha256)),
          (result) => runImageResponse(parameters.sha256, headers["if-none-match"], result),
        ),
    },
    listEligibleRunImages: {
      handle: ({ parameters }) => answer(() => factory.listEligibleRunImages(parameters.projectId)),
    },
    deleteRunImages: {
      body: { bytes: 131_072, message: "Send image digests as JSON up to 128 KiB." },
      handle: ({ input }) => answer(() => factory.deleteRunImages(input)),
    },
  };
}

function connectionRoutes(factory: AgentEasel): RouteEntries<typeof connectionOperations> {
  return {
    getReportingInstallations: { handle: () => answer(() => factory.getReportingInstallations()) },
    installReporting: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.installReporting(input)),
    },
    recheckReporting: { handle: () => answer(() => factory.recheckReporting()) },
    recheckRuntime: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.recheckRuntime(input)),
    },
    getConnection: { handle: () => answer(() => factory.getConnection()) },
    configureConnection: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.configureConnection(input)),
    },
    recheckConnection: { handle: () => answer(() => factory.recheckConnection()) },
    authorizeConnection: {
      handle: () => answer(() => factory.authorizeConnection()),
    },
    openConnectionAuthorization: {
      handle: () => answer(() => factory.openConnectionAuthorization()),
    },
    getFirstRunSetup: {
      handle: ({ parameters }) => answer(() => factory.getFirstRunSetup(parameters.poll)),
    },
    completeFirstRunSetup: {
      handle: () => answer(() => factory.completeFirstRunSetup()),
    },
  };
}

function chatControlRoutes(factory: AgentEasel): RouteEntries<typeof chatControlOperations> {
  return {
    getChatModelSettings: {
      handle: () => answer(() => factory.getChatModelSettings()),
    },
    updateChatModelSettings: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.updateChatModelSettings(input)),
    },
    testChatModel: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.testChatModel(input)),
    },
    getDiscordSettings: {
      handle: () => answer(() => factory.getDiscordSettings()),
    },
    updateDiscordConnection: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.updateDiscordConnection(input)),
    },
    checkDiscordConnection: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.checkDiscordConnection(input)),
    },
    updateDiscordAccess: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.updateDiscordAccess(input)),
    },
    sendDiscordAccessTest: {
      handle: () => answer(() => factory.sendDiscordAccessTest()),
    },
    setChatControlEnabled: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.setChatControlEnabled(input)),
    },
    retryChatDelivery: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.retryChatDelivery(input)),
    },
  };
}

function projectRoutes(
  factory: AgentEasel,
): RouteEntries<typeof projectOperations & typeof projectServerOperations> {
  const favicon = {
    protocolOptional: true,
    handle: ({ parameters }: { readonly parameters: { readonly id: string } }) =>
      Effect.map(
        Effect.promise(() => factory.getProjectFavicon(parameters.id)),
        sendFaviconResponse,
      ),
  } as const;
  return {
    listProjects: { handle: () => answer(() => factory.listProjects()) },
    recheckProjects: { handle: () => answer(() => factory.recheckProjects()) },
    addRepository: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.addRepository(input)),
    },
    selectProject: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.selectProject(input)),
    },
    getProjectFavicon: favicon,
    getProjectReadiness: {
      handle: ({ parameters }) => answer(() => factory.getProjectReadiness(parameters.id)),
    },
    headProjectFavicon: favicon,
  };
}

function flowRoutes(factory: AgentEasel): RouteEntries<typeof flowOperations> {
  return {
    listFlows: { handle: () => answer(() => factory.listFlows()) },
    createFlow: {
      body: definitionBody,
      handle: ({ input }) => answer(() => factory.createFlow(input), 201),
    },
    validateFlow: {
      body: definitionBody,
      handle: ({ parameters, input }) => answer(() => factory.validateFlow(parameters.id, input)),
    },
    getFlow: { handle: ({ parameters }) => answer(() => factory.getFlow(parameters.id)) },
    listFlowFindings: {
      body: definitionBody,
      handle: ({ parameters, input }) =>
        answer(() => factory.listFlowFindings(parameters.id, input)),
    },
    removeFlow: { handle: ({ parameters }) => answer(() => factory.removeFlow(parameters.id)) },
    previewFlowDuplicate: {
      body: standardBody,
      handle: ({ parameters, input }) =>
        answer(() => factory.previewFlowDuplicate(parameters.id, input)),
    },
    duplicateFlow: {
      body: definitionBody,
      handle: ({ parameters, input }) =>
        answer(() => factory.duplicateFlow(parameters.id, input), 201),
    },
    updateFlow: {
      body: definitionBody,
      handle: ({ parameters, input }) => answer(() => factory.updateFlow(parameters.id, input)),
    },
    changeFlowOwner: {
      body: standardBody,
      handle: ({ parameters, input }) =>
        answer(() => factory.changeFlowOwner(parameters.id, input)),
    },
    exportFlow: { handle: ({ parameters }) => answer(() => factory.exportFlow(parameters.id)) },
  };
}

function agentRoutes(factory: AgentEasel): RouteEntries<typeof agentOperations> {
  return {
    getAgentCapabilities: { handle: () => answer(() => factory.getAgentCapabilities()) },
    listAgents: { handle: () => answer(() => factory.listAgents()) },
    reserveAgentCreate: { handle: () => answer(() => factory.reserveAgentCreate()) },
    createAgent: {
      body: definitionBody,
      handle: ({ input }) => answer(() => factory.createAgent(input), 201),
    },
    getAgent: { handle: ({ parameters }) => answer(() => factory.getAgent(parameters.id)) },
    getAgentCreateOutcome: {
      handle: ({ parameters }) => answer(() => factory.getAgentCreateOutcome(parameters.id)),
    },
    duplicateAgent: {
      body: standardBody,
      handle: ({ parameters, input }) =>
        answer(() => factory.duplicateAgent(parameters.id, input), 201),
    },
    updateAgent: {
      body: definitionBody,
      handle: ({ parameters, input }) => answer(() => factory.updateAgent(parameters.id, input)),
    },
    changeAgentOwner: {
      body: standardBody,
      handle: ({ parameters, input }) =>
        answer(() => factory.changeAgentOwner(parameters.id, input)),
    },
    removeAgent: { handle: ({ parameters }) => answer(() => factory.removeAgent(parameters.id)) },
    exportAgent: { handle: ({ parameters }) => answer(() => factory.exportAgent(parameters.id)) },
  };
}

function triggerRoutes(factory: AgentEasel): RouteEntries<typeof triggerOperations> {
  return {
    getTriggerReadiness: {
      handle: ({ parameters }) =>
        answer(() =>
          factory.getTriggerReadiness(
            parameters.projectId,
            parameters.flowId,
            parameters.triggerId,
          ),
        ),
    },
    listTriggers: { handle: () => answer(() => factory.listTriggers()) },
    createTrigger: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.createTrigger(input), 201),
    },
    getTrigger: { handle: ({ parameters }) => answer(() => factory.getTrigger(parameters.id)) },
    updateTrigger: {
      body: standardBody,
      handle: ({ parameters, input }) => answer(() => factory.updateTrigger(parameters.id, input)),
    },
    setTriggerEnabled: {
      body: standardBody,
      handle: ({ parameters, input }) =>
        answer(() => factory.setTriggerEnabled(parameters.id, input)),
    },
    runTrigger: {
      body: optionalStandardBody,
      handle: ({ parameters, input }) => answer(() => factory.runTrigger(parameters.id, input)),
    },
    previewNewTrigger: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.previewNewTrigger(input)),
    },
    previewTrigger: {
      body: standardBody,
      handle: ({ parameters, input }) => answer(() => factory.previewTrigger(parameters.id, input)),
    },
    removeTrigger: {
      handle: ({ parameters }) => answer(() => factory.removeTrigger(parameters.id)),
    },
  };
}

const diagnosticExportHeaders = {
  "content-type": "text/plain; charset=utf-8",
  "content-disposition": 'attachment; filename="agenteasel-diagnostic-log.txt"',
  "cache-control": "no-store",
} as const;

function diagnosticRoutes(factory: AgentEasel): RouteEntries<typeof diagnosticOperations> {
  return {
    getDiagnosticLog: { handle: () => answer(() => factory.getDiagnosticLog()) },
    setDiagnosticRecording: {
      body: standardBody,
      handle: ({ input }) => answer(() => factory.setDiagnosticRecording(input)),
    },
    deleteDiagnosticLog: {
      handle: () => answer(() => factory.deleteDiagnosticLog()),
    },
    listDiagnosticAttempts: {
      handle: ({ parameters }) =>
        answer(() =>
          factory.listDiagnosticAttempts(parameters.cursor, parameters.limit, parameters.ids),
        ),
    },
    exportDiagnosticLog: {
      protocolOptional: true,
      handle: () =>
        Effect.map(Effect.promise(factory.exportDiagnosticLog), (result) =>
          result.ok
            ? HttpServerResponse.text(result.value, {
                status: 200,
                headers: diagnosticExportHeaders,
              })
            : resultResponse(result),
        ),
    },
  };
}

function importRoutes(factory: AgentEasel): RouteEntries<typeof definitionImportOperations> {
  return {
    reviewImport: {
      body: importBody,
      handle: ({ input }) => answer(() => factory.reviewImport(input)),
    },
    commitImport: {
      body: importBody,
      handle: ({ input }) => answer(() => factory.commitImport(input), 201),
    },
  };
}
