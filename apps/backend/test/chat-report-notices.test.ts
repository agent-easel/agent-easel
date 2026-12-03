import { assert, expect, it } from "@effect/vitest";
import { isStatusCard, noticesIn, runsOf, startingWorld } from "./support/chat-actions.ts";
import {
  discordBot,
  discordConnectionSave,
  discordSettingsWhen,
  turnedOn,
} from "./support/chat-control.ts";
import {
  COLLABORATOR_ID,
  invocation,
  requestMessages,
  savedAccess,
  THREAD,
  toolResults,
  userEnvelopes,
} from "./support/chat-conversation.ts";
import { addedProject, calls, readRun } from "./support/chat-runs.ts";
import { type CreatedMessage, PARTICIPANT_ID, unproven } from "./support/controlled-discord.ts";
import {
  machineRecord,
  nativeRequestAnswered,
  nativeRequestShown,
  noticeCreated,
  pausedAttentionCreate,
  pausedSettlementProblem,
  prose,
  revokedNoticeCreate,
} from "./support/report-notices.ts";
import {
  fanOutFlow,
  humanReviewFlow,
  launchedWorkers,
  longEntryNamesFlow,
  missingReport,
  observeFor,
  optionalEndingFlow,
  resultHeld,
  resultReleasedToHumanReview,
  resultReported,
  settled,
  settleUnresolved,
  singleWorkerFlow,
  type ReadyFlowShape,
  woke,
  workingReportedIdle,
  workerWorking,
} from "./support/scenarios.ts";
import { chatStartedRun, messageShows } from "./support/status-cards.ts";

type World = Awaited<ReturnType<typeof startingWorld>>;
type Worker = Awaited<ReturnType<typeof chatStartedRun>>["worker"];

const MESSAGES = new RegExp(`^/api/v10/channels/${THREAD}/messages$`);
const REQUESTER_MENTION = `<@${PARTICIPANT_ID}>`;
/** The other application a replaced Discord connection names. */
const otherBot = { token: "other-bot-token.discord.secret", applicationId: "123456789012345679" };

const mentionNamedFlow: ReadyFlowShape = async (world) => {
  const { agent, flow } = await singleWorkerFlow(world);
  const saved = await world.factory.updateFlow(flow.id, {
    name: "@everyone Flow",
    expectedRevision: flow.revision,
    expectedProjectId: flow.projectId,
    graph: {
      ...flow.graph,
      blocks: flow.graph.blocks.map((block) => ({
        ...block,
        name: `@here ${REQUESTER_MENTION}`,
      })),
    },
  });
  assert(saved.ok, JSON.stringify(saved));
  return { agent, flow: saved.value };
};

function expectNoticePing(discord: World["discord"], notice: CreatedMessage) {
  expect(notice.content).toContain(REQUESTER_MENTION);
  expect(discord.requested("POST", MESSAGES)).toContainEqual(
    expect.objectContaining({
      body: expect.objectContaining({
        content: notice.content,
        allowed_mentions: { parse: [], users: [PARTICIPANT_ID] },
      }),
    }),
  );
}

const isCompletion = (message: CreatedMessage) => /^✅ .+ finished\.\n/.test(message.content);
const completions = (discord: World["discord"]) => discord.created.filter(isCompletion);

const isArchiveNotice = (message: CreatedMessage) =>
  /^🗄️ .+ was archived\.\n/.test(message.content);
const archiveNotices = (discord: World["discord"]) => discord.created.filter(isArchiveNotice);

async function archiveNoticeCreated(discord: World["discord"]) {
  await discord.createdWhere(isArchiveNotice, 1);
  return archiveNotices(discord)[0]!;
}

async function completionCreated(discord: World["discord"], ordinal = 1) {
  await discord.createdWhere(isCompletion, ordinal);
  return completions(discord)[ordinal - 1]!;
}

async function completionProblem(
  factory: Pick<World["factory"], "getDiscordSettings">,
  state: "failed" | "unknown" | "retrying",
) {
  const matches = (problem: { purpose: string; state: string }) =>
    problem.purpose === "completion" && problem.state === state;
  const settings = await discordSettingsWhen(factory, (current) =>
    current.delivery.problems.some(matches),
  );
  return settings.delivery.problems.find(matches)!;
}

function expectSilentEdit(discord: World["discord"], notice: CreatedMessage) {
  expect(notice.content).not.toContain(REQUESTER_MENTION);
  expect(discord.requested("PATCH", new RegExp(`/messages/${notice.id}$`))).toContainEqual(
    expect.objectContaining({ body: { content: notice.content, allowed_mentions: { parse: [] } } }),
  );
}

const noticeReply = (notice: CreatedMessage) =>
  invocation("620000000000000001", {
    authorId: COLLABORATOR_ID,
    content: "what about this one?",
    replyTo: {
      id: notice.id,
      channelId: THREAD,
      authorId: discordBot.applicationId,
      content: notice.content,
      authorIsBot: true,
    },
  });

/** The Run's worker reports its result, its turn ends and Factory settles the Run. */
async function finished(world: Pick<World, "world">, worker: Worker) {
  await resultReported(world.world, worker, { message: "Implemented the requested result." });
  await settled(world.world, worker);
}

/** A chat-started Run of the Human review Flow whose Review waits on its pending occurrence. */
async function reviewPending(world: World) {
  const started = await chatStartedRun(world);
  await resultReported(world.world, started.worker);
  const review = await resultReleasedToHumanReview(world.world, started.worker);
  return { ...started, occurrence: review.occurrence };
}

const turnedOff = async (world: Pick<World, "factory">) =>
  assert((await world.factory.setChatControlEnabled({ enabled: false })).ok);

/**
 * A chat-started Run of the Fan-out Flow that, while Chat control was Off, got a native request on
 * Second entry that was answered again, a native request on Entry worker and a missing report on
 * Second entry still pending.
 */
async function mattersWhileOff(world: World) {
  const { runId } = await chatStartedRun(world);
  const { workers } = await launchedWorkers(world.world, runId);
  const entry = workers.find((worker) => worker.flowBlockId === "worker")!;
  const second = workers.find((worker) => worker.flowBlockId === "second")!;
  await turnedOff(world);
  await nativeRequestShown(world.world, second);
  await nativeRequestAnswered(world.world, second);
  await nativeRequestShown(world.world, entry);
  await missingReport(world.world, second);
  return { runId, entry, second };
}

/** Saves `otherBot`'s token while Chat control is Off, so the next session replaces the application. */
async function applicationReplaced(world: World) {
  world.discord.addBot(otherBot);
  await turnedOff(world);
  const replaced = await world.factory.updateDiscordConnection(
    discordConnectionSave({ revision: 1, token: { kind: "replace", value: otherBot.token } }),
  );
  assert(replaced.ok, JSON.stringify(replaced));
}

it("automatic settlement posts one plain completion notice to the requester in the originating thread", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  await resultReported(world.world, worker, { message: "Implemented the requested result." });

  // Act
  assert((await world.factory.reconcileRuns()).ok);

  // Assert
  const notice = await completionCreated(world.discord);
  expect(notice.channelId).toBe(THREAD);
  expect(prose(notice.content)).toBe(
    `✅ ${REQUESTER_MENTION} **EASEL-1 · Improve search** finished.\nSettled automatically.\nReply here to inspect the result or choose what to do next.`,
  );
  expect(machineRecord(notice.content)).toStrictEqual({
    v: 1,
    event: "completion",
    id: expect.any(String),
    runId: expect.any(String),
    runNumber: 1,
    cycle: 1,
    settlement: "automatic",
    ending: null,
  });
  expectNoticePing(world.discord, notice);
  expect(noticesIn(world.discord)).toStrictEqual([notice]);
});

it("reaching Finish names the settlement and the exact ending, and neither the prompt nor the result", async (c) => {
  // Arrange
  const world = await startingWorld(c, optionalEndingFlow);
  const { worker } = await chatStartedRun(world);
  await resultReported(world.world, worker, { message: "Implemented the requested result." });

  // Act
  assert((await world.factory.reconcileRuns()).ok);

  // Assert
  const notice = await completionCreated(world.discord);
  expect(prose(notice.content)).toBe(
    `✅ ${REQUESTER_MENTION} **EASEL-1 · Improve search** finished.\nSettled at Finish ending "Delivered".\nReply here to inspect the result or choose what to do next.`,
  );
  expect(machineRecord(notice.content)).toMatchObject({
    event: "completion",
    cycle: 1,
    settlement: "finish",
    ending: "Delivered",
  });
  expect(notice.content).not.toContain("Implemented the requested result.");
  expectNoticePing(world.discord, notice);
});

it("a Run posts a new completion when it settles again, even after its first notice was deleted", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  await finished(world, worker);
  const first = await completionCreated(world.discord);
  world.discord.deleteMessage(first.id);
  expect((await world.factory.runtime.submit(workerWorking(worker.blockId))).code).toBe("ACCEPTED");
  await resultReported(world.world, worker);

  // Act
  assert((await world.factory.reconcileRuns()).ok);

  // Assert
  const second = await completionCreated(world.discord, 2);
  expect(completions(world.discord)).toStrictEqual([
    expect.objectContaining({ id: first.id, deleted: true }),
    second,
  ]);
  expect(second.id).not.toBe(first.id);
  expect(machineRecord(first.content)).toMatchObject({ event: "completion", cycle: 1 });
  expect(machineRecord(second.content)).toMatchObject({ event: "completion", cycle: 2 });
  expect(machineRecord(second.content).id).not.toBe(machineRecord(first.content).id);
  expectNoticePing(world.discord, second);
});

it("a completion's event id is the same in every attempt to deliver it", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  world.discord.faultMessages("rate-limited");

  // Act
  await finished(world, worker);

  // Assert
  const notice = await completionCreated(world.discord);
  const attempts = world.discord
    .requested("POST", MESSAGES)
    .map((request) => (request.body as { content: string }).content)
    .filter((content) => content.startsWith("✅"));
  expect(attempts.length).toBeGreaterThan(1);
  expect(new Set(attempts.map((content) => machineRecord(content).id))).toStrictEqual(
    new Set([machineRecord(notice.content).id]),
  );
});

it("reactivating a Run retires its completion waiting for a rate-limit retry", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker, card } = await chatStartedRun(world);
  world.discord.faultMessages("rate-limited");
  await finished(world, worker);
  const problem = await completionProblem(world.factory, "retrying");

  // Act
  const accepted = await world.factory.runtime.submit(workerWorking(worker.blockId));

  // Assert
  expect(accepted.code).toBe("ACCEPTED");
  await messageShows(world.discord, card, /· 🟢 Active · /);
  await discordSettingsWhen(world.factory, (current) =>
    current.delivery.problems.every(({ id }) => id !== problem.id),
  );
  expect(completions(world.discord)).toEqual([]);
});

it("Retry refuses an unproven completion after its Run was Archived", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker, runId } = await chatStartedRun(world);
  world.discord.faultMessages(...unproven("failed"));
  await finished(world, worker);
  const problem = await completionProblem(world.factory, "unknown");

  const archived = await world.factory.archiveRun(runId);
  assert(archived.ok, JSON.stringify(archived));

  // Act
  const retried = await world.factory.retryChatDelivery({
    deliveryId: problem.id,
    duplicateRiskAccepted: true,
  });

  // Assert
  expect(retried).toMatchObject({ ok: false, error: { code: "conflict" } });
  const settings = await world.factory.getDiscordSettings();
  assert(settings.ok, JSON.stringify(settings));
  expect(settings.value.delivery.problems.map(({ id }) => id)).not.toContain(problem.id);
  expect(completions(world.discord)).toEqual([]);
});

it("reconnecting Discord delivers the completion owed during the Gateway outage", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  world.discord.holdResume();
  world.discord.interruptSessions();
  await world.discord.resumeAttempted();
  await finished(world, worker);
  expect(completions(world.discord)).toEqual([]);

  // Act
  world.discord.releaseResume();

  // Assert
  expectNoticePing(world.discord, await completionCreated(world.discord));
});

it("reopening AgentEasel discovers a completion whose worker finished while the backend was stopped", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  await resultHeld(world.world, worker);
  await world.factory.close();
  world.t3.threads.endThreadRun(worker.threadId, worker.executionId, "completed");

  // Act
  await world.open();

  // Assert
  expectNoticePing(world.discord, await completionCreated(world.discord));
});

it("regrant reports a later settlement without replaying a Run that settled during revocation", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const revoked = await chatStartedRun(world);
  const later = await chatStartedRun(world, 2, "Later authorized work");
  const other = await addedProject({ f: world.factory, h: world.harness }, "other");
  await savedAccess(world.factory, [PARTICIPANT_ID, COLLABORATOR_ID], [other.id]);
  await finished(world, revoked.worker);
  await savedAccess(world.factory, [PARTICIPANT_ID, COLLABORATOR_ID], [world.project.id, other.id]);
  await messageShows(world.discord, revoked.card, /· ✅ Settled · /);
  await resultReported(world.world, later.worker);

  // Act
  assert((await world.factory.reconcileRuns()).ok);

  // Assert
  const notice = await completionCreated(world.discord);
  expect(notice.content).toContain("**EASEL-2 · Later authorized work** finished.");
  expectNoticePing(world.discord, notice);
  expect(completions(world.discord)).toHaveLength(1);
});

it("Retry refuses a locked-thread completion after the Project is revoked and regranted", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  const other = await addedProject({ f: world.factory, h: world.harness }, "other");
  world.discord.archiveThread(THREAD, { locked: true });
  await finished(world, worker);
  const problem = await completionProblem(world.factory, "failed");
  expect(problem.message).toContain("Unlock it in Discord, then retry.");
  await savedAccess(world.factory, [PARTICIPANT_ID, COLLABORATOR_ID], [other.id]);
  world.discord.unlockThread(THREAD);

  await savedAccess(world.factory, [PARTICIPANT_ID, COLLABORATOR_ID], [world.project.id, other.id]);

  // Act
  const retried = await world.factory.retryChatDelivery({
    deliveryId: problem.id,
    duplicateRiskAccepted: false,
  });

  // Assert
  expect(retried).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(completions(world.discord)).toEqual([]);
});

it("Project revocation cancels an unconfirmed completion without replaying that settlement after regrant", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  const known = await chatStartedRun(world, 2);
  const ordinal = world.discord.requested("POST", MESSAGES).length + 1;
  world.discord.faultMessages("paused-failure");
  await finished(world, worker);
  await revokedNoticeCreate(world, known.runId, ordinal);

  // Act
  world.discord.releaseMessages();

  // Assert
  await messageShows(world.discord, known.card, /· 💤 Snoozed · /);
  const settings = await world.factory.getDiscordSettings();
  assert(settings.ok);
  expect(settings.value.delivery.problems).toEqual([]);
  expect(world.discord.requested("POST", MESSAGES)).toHaveLength(ordinal);
  expect(completions(world.discord)).toEqual([]);
});

it("application replacement delivers the completion owed while Off and leaves the first Run's delivered notice alone", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const first = await chatStartedRun(world);
  await finished(world, first.worker);
  const original = await completionCreated(world.discord);
  const second = await chatStartedRun(world, 2, "Follow-up work");
  await applicationReplaced(world);
  await finished(world, second.worker);

  // Act
  await turnedOn(world.factory, world.discord, 2);

  // Assert
  const recovered = await completionCreated(world.discord, 2);
  expect(recovered.applicationId).toBe(otherBot.applicationId);
  expect(recovered.content).toContain("**EASEL-2 · Follow-up work** finished.");
  expect(completions(world.discord)).toStrictEqual([original, recovered]);
});

it("an unproven completion requires warned Retry and delivers without a ping after requester removal", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  world.discord.faultMessages(...unproven("failed"));
  await finished(world, worker);
  const problem = await completionProblem(world.factory, "unknown");
  await savedAccess(world.factory, [COLLABORATOR_ID], [world.project.id]);
  const unwarned = await world.factory.retryChatDelivery({
    deliveryId: problem.id,
    duplicateRiskAccepted: false,
  });
  expect(unwarned).toMatchObject({
    ok: false,
    error: {
      code: "validation",
      issues: [expect.objectContaining({ code: "chat_delivery_duplicate_risk" })],
    },
  });

  // Act
  const retried = await world.factory.retryChatDelivery({
    deliveryId: problem.id,
    duplicateRiskAccepted: true,
  });

  // Assert
  assert(retried.ok, JSON.stringify(retried));
  const notice = await completionCreated(world.discord);
  expect(notice.content).not.toContain(REQUESTER_MENTION);
  expect(world.discord.requested("POST", MESSAGES).at(-1)?.body).toEqual(
    expect.objectContaining({ content: notice.content, allowed_mentions: { parse: [] } }),
  );
});

it("a reply to a completion gives the model the Run ID while a revoked Project blocks the read", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { runId, worker } = await chatStartedRun(world);
  await finished(world, worker);
  const notice = await completionCreated(world.discord);
  const other = await addedProject({ f: world.factory, h: world.harness }, "other");
  await savedAccess(world.factory, [PARTICIPANT_ID, COLLABORATOR_ID], [other.id]);
  world.model.script(calls(readRun({ run: runId })), { text: "Not visible here." });
  const requests = world.model.requests.length;

  // Act
  world.discord.deliver(noticeReply(notice));

  // Assert
  await world.model.requested(requests + 2);
  expect(userEnvelopes(world.model, requests).at(-1)).toEqual(
    expect.objectContaining({ referencedRun: runId }),
  );
  expect(JSON.stringify(requestMessages(world.model, requests))).not.toContain(
    "Reply here to inspect the result or choose what to do next.",
  );
  expect(toolResults(world.model, requests + 1)).toEqual([
    expect.objectContaining({ error: "not_found" }),
  ]);
});

it("a Needs input matter in a locked thread posts no notice there, even though the bot may post in locked threads, and Settings asks to unlock it", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  world.discord.archiveThread(THREAD, { locked: true });
  const messages = world.discord.created.length;

  // Act
  await nativeRequestShown(world.world, worker);

  // Assert
  const settings = await discordSettingsWhen(world.factory, (current) =>
    current.delivery.problems.some((problem) => problem.purpose === "attention"),
  );
  expect(settings.delivery.problems).toContainEqual(
    expect.objectContaining({
      purpose: "attention",
      state: "failed",
      threadId: THREAD,
      message:
        "The thread is locked, and AgentEasel never unlocks threads. Unlock it in Discord, then retry.",
    }),
  );
  expect(world.discord.created.slice(messages)).toStrictEqual([]);
});

it("a new Human step pings the requester once and points to a review in the thread", async (c) => {
  // Arrange
  const world = await startingWorld(c, humanReviewFlow);
  const { worker } = await chatStartedRun(world);
  await resultReported(world.world, worker);

  // Act
  await resultReleasedToHumanReview(world.world, worker);

  // Assert
  const notice = await noticeCreated(world.discord);
  expect(prose(notice.content)).toMatch(
    new RegExp(
      `^🙋 <@${PARTICIPANT_ID}> \\*\\*EASEL-1 · Improve search\\*\\* needs input\\n• Human step Review waits for an answer — ask here to answer it$`,
    ),
  );
  expect(notice.components).toEqual([]);
  expect(machineRecord(notice.content)).toStrictEqual({
    v: 1,
    event: "attention",
    id: expect.any(String),
    runId: expect.any(String),
    runNumber: 1,
    matters: [{ id: expect.any(String), kind: "human", act: "thread" }],
    more: 0,
  });
  expectNoticePing(world.discord, notice);
});

it("answering the Human step edits its notice in place to resolved, without a new message", async (c) => {
  // Arrange
  const world = await startingWorld(c, humanReviewFlow);
  const { occurrence } = await reviewPending(world);
  const notice = await noticeCreated(world.discord);
  const messages = world.discord.created.length;

  // Act
  const answered = await world.factory.answerHumanOccurrence(occurrence.id, { exitId: "approve" });

  // Assert
  assert(answered.ok, JSON.stringify(answered));
  const shown = await messageShows(world.discord, notice, /· ✅ resolved\n/);
  expect(prose(shown.content)).toMatch(
    new RegExp(
      "^🙋 \\*\\*EASEL-1 · Improve search\\*\\* needs input · ✅ resolved\\n• ~~Human step Review waits for an answer~~ ✅$",
    ),
  );
  expect(world.discord.created).toHaveLength(messages);
  expectSilentEdit(world.discord, shown);
});

it("a native T3 Code request of a Snoozed Run posts a Needs input notice to answer it in T3 Code", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);

  // Act
  await woke(world.world, worker);

  // Assert
  const notice = await noticeCreated(world.discord);
  expect(prose(notice.content)).toMatch(
    new RegExp(
      `^🙋 ${REQUESTER_MENTION} \\*\\*EASEL-1 · Improve search\\*\\* needs input\\n• Entry worker has a T3 Code request — answer it in T3 Code$`,
    ),
  );
  expect(machineRecord(notice.content)).toMatchObject({
    event: "attention",
    matters: [{ kind: "native-request", act: "t3" }],
  });
  expectNoticePing(world.discord, notice);
});

it("catch-up reports a recorded request without adding an idle worker's T3 Code review state", async (c) => {
  // Arrange
  const world = await startingWorld(c, fanOutFlow);
  const { runId, worker } = await chatStartedRun(world);
  const { workers } = await launchedWorkers(world.world, runId);
  const second = workers.find((item) => item.flowBlockId === "second")!;
  await turnedOff(world);
  await workingReportedIdle(world.world, second);
  await nativeRequestShown(world.world, worker);

  // Act
  await turnedOn(world.factory, world.discord, 2);

  // Assert
  const notice = await noticeCreated(world.discord);
  expect(notice.content.split("\n").slice(1, -1)).toStrictEqual([
    "• Entry worker has a T3 Code request — answer it in T3 Code",
  ]);
  expect(noticesIn(world.discord)).toStrictEqual([notice]);
});

it("a confirmed Settle that could not stop workers posts a Problem notice in the originating thread", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);

  // Act
  await settleUnresolved(world.world, worker);

  // Assert
  const notice = await noticeCreated(world.discord);
  expect(notice.channelId).toBe(THREAD);
  expect(prose(notice.content)).toMatch(
    new RegExp(
      `^⚠️ ${REQUESTER_MENTION} \\*\\*EASEL-1 · Improve search\\*\\* has a Problem\\n• Settle could not stop workers — check it in AgentEasel$`,
    ),
  );
  expect(machineRecord(notice.content)).toMatchObject({
    event: "attention",
    matters: [{ kind: "settlement-unresolved", act: "factory" }],
  });
  expectNoticePing(world.discord, notice);
});

it("manual settlement after a failed Stop resolves the Problem notice and posts a completion", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { runId, worker } = await chatStartedRun(world);
  await settleUnresolved(world.world, worker);
  const notice = await noticeCreated(world.discord);
  world.world.t3.contract.support.stop = true;
  world.world.t3.threads.stopsEndThreads();

  // Act
  const settledRun = await world.factory.settleRun(runId, { stopWorkers: true });

  // Assert
  assert(settledRun.ok, JSON.stringify(settledRun));
  const shown = await messageShows(world.discord, notice, /· ✅ resolved\n/);
  expect(prose(shown.content)).toMatch(
    new RegExp(
      "^⚠️ \\*\\*EASEL-1 · Improve search\\*\\* has a Problem · ✅ resolved\\n• ~~Settle could not stop workers~~ ✅$",
    ),
  );
  expectNoticePing(world.discord, await completionCreated(world.discord));
});

it("a notice pings only the requester and leaves mention syntax in Run, Flow, and Block names inert", async (c) => {
  // Arrange
  const world = await startingWorld(c, mentionNamedFlow);
  const { worker, card } = await chatStartedRun(
    world,
    1,
    `@everyone @here <@&123456789012345678> ${REQUESTER_MENTION}\nNow.`,
  );

  // Act
  await nativeRequestShown(world.world, worker);

  // Assert
  const notice = await noticeCreated(world.discord);
  expect(notice.content).toContain(
    `**EASEL-1 · @\u200beveryone @\u200bhere <@\u200b&123456789012345678> <@\u200b${PARTICIPANT_ID}>**`,
  );
  expect(notice.content.split(REQUESTER_MENTION)).toHaveLength(2);
  expect(notice.content).toContain(
    `• @\u200bhere <@\u200b${PARTICIPANT_ID}> has a T3 Code request`,
  );
  expect(card.content).toContain("🔀 @\u200beveryone Flow");
  expectNoticePing(world.discord, notice);
});

it("after Chat control was Off, one catch-up lists each matter still pending on its own line, and nothing for a matter that opened and resolved meanwhile", async (c) => {
  // Arrange
  const world = await startingWorld(c, fanOutFlow);
  await mattersWhileOff(world);
  const messages = world.discord.created.length;

  // Act
  await turnedOn(world.factory, world.discord, 2);

  // Assert
  const notice = await noticeCreated(world.discord);
  expect(prose(notice.content)).toMatch(
    new RegExp(
      `^📬 ${REQUESTER_MENTION} \\*\\*EASEL-1 · Improve search\\*\\* · while AgentEasel could not post in this thread:\\n• Entry worker has a T3 Code request — answer it in T3 Code\\n• Second entry: report missing — check it in AgentEasel$`,
    ),
  );
  expect(world.discord.created.slice(messages)).toStrictEqual([notice]);
  expectNoticePing(world.discord, notice);
});

it("resolving one matter of a catch-up edits only its own line in place", async (c) => {
  // Arrange
  const world = await startingWorld(c, fanOutFlow);
  const { entry } = await mattersWhileOff(world);
  await turnedOn(world.factory, world.discord, 2);
  const notice = await noticeCreated(world.discord);

  // Act
  await nativeRequestAnswered(world.world, entry);

  // Assert
  const shown = await messageShows(world.discord, notice, /~~/);
  expect(prose(shown.content)).toMatch(
    new RegExp(
      "\\n• ~~Entry worker has a T3 Code request~~ ✅\\n• Second entry: report missing — check it in AgentEasel$",
    ),
  );
  expect(noticesIn(world.discord)).toHaveLength(1);
  expectSilentEdit(world.discord, shown);
});

it("resolving a hidden catch-up matter edits the existing message and removes the requester mention", async (c) => {
  // Arrange
  const world = await startingWorld(c, longEntryNamesFlow);
  const { runId } = await chatStartedRun(world);
  const { workers } = await launchedWorkers(world.world, runId);
  const hidden = workers.at(-1)!;
  await turnedOff(world);
  workers
    .slice(0, -1)
    .map((worker) =>
      world.t3.threads.recordThreadFacts(worker.threadId, { pendingRequestCount: 1 }),
    );
  await observeFor(
    "capture the earlier T3 Code requests",
    world.world,
    runId,
    (run) => run.attention.filter((matter) => matter.kind === "native-request").length === 11,
  );
  world.t3.threads.recordThreadFacts(hidden.threadId, { pendingRequestCount: 1 });
  await observeFor(
    "capture the last T3 Code request",
    world.world,
    runId,
    (run) => run.attention.filter((matter) => matter.kind === "native-request").length === 12,
  );
  await turnedOn(world.factory, world.discord, 2);
  const notice = await noticeCreated(world.discord);
  expectNoticePing(world.discord, notice);
  expect(notice.content).toContain("and 8 more");
  expect(notice.content).not.toContain("Worker 11");
  const visibleBefore = notice.content.split("\n").slice(1, -2);
  world.t3.threads.recordThreadFacts(hidden.threadId, { pendingRequestCount: 0 });

  // Act
  const reconciled = await world.factory.reconcileRuns();

  // Assert
  assert(reconciled.ok, JSON.stringify(reconciled));
  const shown = await messageShows(world.discord, notice, /and 8 more \(1 resolved\)/);
  expect(shown.content.split("\n").slice(1, -2)).toEqual(visibleBefore);
  expectSilentEdit(world.discord, shown);
  expect(noticesIn(world.discord)).toHaveLength(1);
});

it("Project revocation stops a notice nonce retry even after regrant", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { runId, card, ordinal } = await pausedAttentionCreate(world, "paused-failure");
  await revokedNoticeCreate(world, runId, ordinal);

  // Act
  world.discord.releaseMessages();

  // Assert
  await messageShows(world.discord, card, /· 💤 Snoozed · /);
  const posts = world.discord.requested("POST", MESSAGES);
  expect(posts).toHaveLength(ordinal);
  expect(posts.at(-1)?.body).toMatchObject({
    content: expect.stringMatching(/^🙋 .* needs input\n/),
  });
  expect(noticesIn(world.discord)).toEqual([]);
});

it("Project revocation stops a catch-up nonce retry even after regrant", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { runId, worker, card } = await chatStartedRun(world);
  const ordinal = world.discord.requested("POST", MESSAGES).length + 1;
  await turnedOff(world);
  await nativeRequestShown(world.world, worker);
  world.discord.faultMessages("paused-failure");
  await turnedOn(world.factory, world.discord, 2);
  await revokedNoticeCreate(world, runId, ordinal);

  // Act
  world.discord.releaseMessages();

  // Assert
  await messageShows(world.discord, card, /· 💤 Snoozed · /);
  const posts = world.discord.requested("POST", MESSAGES);
  expect(posts).toHaveLength(ordinal);
  expect(posts.at(-1)?.body).toMatchObject({
    content: expect.stringMatching(/^📬 .* · while AgentEasel could not post in this thread:/),
  });
  const settings = await world.factory.getDiscordSettings();
  assert(settings.ok);
  expect(settings.value.delivery.problems).toStrictEqual([
    expect.objectContaining({ purpose: "catch-up", state: "unknown" }),
  ]);
  expect(noticesIn(world.discord)).toEqual([]);
});

it("an attention notice accepted before revocation keeps its duplicate warning when the response is lost after regrant", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { runId, card, ordinal } = await pausedAttentionCreate(world, "paused-lost");
  const notice = await noticeCreated(world.discord);
  world.discord.nonceWindowPassed();
  await revokedNoticeCreate(world, runId, ordinal);

  // Act
  world.discord.releaseMessages();

  // Assert
  await messageShows(world.discord, card, /· 💤 Snoozed · /);
  const settings = await world.factory.getDiscordSettings();
  assert(settings.ok);
  expect(settings.value.delivery.problems).toStrictEqual([
    expect.objectContaining({
      purpose: "attention",
      state: "unknown",
      threadId: THREAD,
      message: expect.stringContaining("Retrying may post it twice."),
    }),
  ]);
  expect(world.discord.requested("POST", MESSAGES)).toHaveLength(ordinal);
  expect(noticesIn(world.discord)).toStrictEqual([notice]);
});

it("a definite refusal across revocation and regrant leaves no notice to retry", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { runId, card, ordinal } = await pausedAttentionCreate(world, "paused-refusal");
  await revokedNoticeCreate(world, runId, ordinal);

  // Act
  world.discord.releaseMessages();

  // Assert
  await messageShows(world.discord, card, /· 💤 Snoozed · /);
  const settings = await world.factory.getDiscordSettings();
  assert(settings.ok);
  expect(settings.value.delivery.problems).toEqual([]);
  expect(world.discord.requested("POST", MESSAGES)).toHaveLength(ordinal);
  expect(noticesIn(world.discord)).toEqual([]);
});

it("a rate-limited catch-up survives a restart and pings the requester once when turned back on", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  await turnedOff(world);
  await nativeRequestShown(world.world, worker);
  const posts = world.discord.requested("POST", MESSAGES).length;
  world.discord.faultMessages("rate-limited");
  await turnedOn(world.factory, world.discord, 2);
  await world.discord.request("POST", MESSAGES, posts + 1);
  await turnedOff(world);
  await world.factory.close();
  const reopened = await world.open();

  // Act
  await turnedOn(reopened, world.discord, 3);

  // Assert
  const notice = await noticeCreated(world.discord);
  expect(prose(notice.content)).toMatch(
    /\n• Entry worker has a T3 Code request — answer it in T3 Code$/,
  );
  expect(noticesIn(world.discord)).toHaveLength(1);
  expectNoticePing(world.discord, notice);
});

it("Archive edits the pending matter's notice and the card, and posts one Archive notice to the requester", async (c) => {
  // Arrange
  const world = await startingWorld(c, humanReviewFlow);
  const { runId, card } = await reviewPending(world);
  const pending = await noticeCreated(world.discord);

  // Act
  const archived = await world.factory.archiveRun(runId);

  // Assert
  assert(archived.ok, JSON.stringify(archived));
  await messageShows(
    world.discord,
    pending,
    /^🙋 \*\*EASEL-1 · Improve search\*\* needs input · ✅ resolved\n/,
  );
  await messageShows(world.discord, card, / · 🗄️ Archived · /);
  const notice = await archiveNoticeCreated(world.discord);
  expect(notice.channelId).toBe(THREAD);
  expect(prose(notice.content)).toBe(
    `🗄️ ${REQUESTER_MENTION} **EASEL-1 · Improve search** was archived.\nArchive is final; its history stays readable in AgentEasel.`,
  );
  expect(machineRecord(notice.content)).toStrictEqual({
    v: 1,
    event: "archive",
    id: expect.any(String),
    runId,
    runNumber: 1,
  });
  expectNoticePing(world.discord, notice);
});

it("an Archive notice is posted once, however often AgentEasel restarts", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { runId } = await chatStartedRun(world);
  assert((await world.factory.archiveRun(runId)).ok);
  await archiveNoticeCreated(world.discord);

  await turnedOff(world);

  // Act
  await world.factory.close();
  const reopened = await world.open();
  await turnedOn(reopened, world.discord, 2);

  // Assert
  expect(archiveNotices(world.discord)).toHaveLength(1);
});

it("an Archive notice owed while Chat control was Off is posted when it is turned on", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { runId } = await chatStartedRun(world);
  await turnedOff(world);
  assert((await world.factory.archiveRun(runId)).ok);
  expect(archiveNotices(world.discord)).toEqual([]);

  // Act
  await turnedOn(world.factory, world.discord, 2);

  // Assert
  expectNoticePing(world.discord, await archiveNoticeCreated(world.discord));
});

it("a Run archived during revocation gets no Archive notice after regrant", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { runId, card } = await chatStartedRun(world);
  const other = await addedProject({ f: world.factory, h: world.harness }, "other");
  await savedAccess(world.factory, [PARTICIPANT_ID, COLLABORATOR_ID], [other.id]);
  assert((await world.factory.archiveRun(runId)).ok);

  // Act
  await savedAccess(world.factory, [PARTICIPANT_ID, COLLABORATOR_ID], [world.project.id, other.id]);

  // Assert
  await messageShows(world.discord, card, / · 🗄️ Archived · /);
  expect(archiveNotices(world.discord)).toEqual([]);
});

it("an unproven Archive notice requires warned Retry and posts once", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { runId } = await chatStartedRun(world);
  world.discord.faultMessages(...unproven("failed"));
  assert((await world.factory.archiveRun(runId)).ok);
  const isUnknown = (item: { purpose: string; state: string }) =>
    item.purpose === "archive" && item.state === "unknown";
  const settings = await discordSettingsWhen(world.factory, (current) =>
    current.delivery.problems.some(isUnknown),
  );
  const problem = settings.delivery.problems.find(isUnknown)!;

  // Act
  const retried = await world.factory.retryChatDelivery({
    deliveryId: problem.id,
    duplicateRiskAccepted: true,
  });

  // Assert
  assert(retried.ok, JSON.stringify(retried));
  expectNoticePing(world.discord, await archiveNoticeCreated(world.discord));
  expect(archiveNotices(world.discord)).toHaveLength(1);
});

it("a Problem after regrant posts without replaying attention from the revoked interval", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker, card } = await chatStartedRun(world);
  const other = await addedProject({ f: world.factory, h: world.harness }, "other");
  await savedAccess(world.factory, [PARTICIPANT_ID, COLLABORATOR_ID], [other.id]);
  await nativeRequestShown(world.world, worker);

  await savedAccess(world.factory, [PARTICIPANT_ID, COLLABORATOR_ID], [world.project.id, other.id]);
  await messageShows(world.discord, card, /\n🙋 /);
  await pausedSettlementProblem(world, worker);

  // Act
  world.discord.releaseMessages();

  // Assert
  const notice = await noticeCreated(world.discord);
  expect(notice.content).toMatch(
    new RegExp(`^⚠️ ${REQUESTER_MENTION} \\*\\*EASEL-1 · Improve search\\*\\* has a Problem\\n`),
  );
  expect(noticesIn(world.discord)).toStrictEqual([notice]);
});

it("after the Discord application is replaced, the old bot's notice is not edited when its matter resolves and nothing is posted again", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  await nativeRequestShown(world.world, worker);
  const notice = await noticeCreated(world.discord);
  const shownBefore = notice.content;
  await applicationReplaced(world);
  await nativeRequestAnswered(world.world, worker);

  // Act
  await turnedOn(world.factory, world.discord, 2);

  // Assert
  const fromNewBot = (message: { applicationId: string; content: string }) =>
    message.applicationId === otherBot.applicationId && isStatusCard(message);
  await world.discord.createdWhere(fromNewBot, 1);
  expect(noticesIn(world.discord)).toStrictEqual([
    expect.objectContaining({ id: notice.id, content: shownBefore }),
  ]);
  expect(world.discord.requested("PATCH", new RegExp(`/messages/${notice.id}$`))).toEqual([]);
});

it("a later Problem posts without recreating a deleted notice whose matter resolved", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  await nativeRequestShown(world.world, worker);
  const notice = await noticeCreated(world.discord);
  world.discord.deleteMessage(notice.id);

  await nativeRequestAnswered(world.world, worker);
  await world.discord.request("PATCH", new RegExp(`/messages/${notice.id}$`));
  await pausedSettlementProblem(world, worker);

  // Act
  world.discord.releaseMessages();

  // Assert
  const problem = await noticeCreated(world.discord, 2);
  expect(problem.content).toContain("• Settle could not stop workers");
  expect(noticesIn(world.discord)).toStrictEqual([
    expect.objectContaining({ id: notice.id, deleted: true }),
    problem,
  ]);
});

it("a notice whose create Discord may have performed leaves Settings without a Retry once its matter resolved", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  world.discord.faultMessages(...unproven("lost"));
  await nativeRequestShown(world.world, worker);
  await discordSettingsWhen(world.factory, (settings) =>
    settings.delivery.problems.some(
      (problem) => problem.purpose === "attention" && problem.state === "unknown",
    ),
  );

  // Act
  await nativeRequestAnswered(world.world, worker);

  // Assert
  const settings = await discordSettingsWhen(
    world.factory,
    (current) => current.delivery.problems.length === 0,
  );
  expect(settings.needsAttention).toBe(false);
  expect(noticesIn(world.discord)).toHaveLength(1);
});

it("the warned Retry of a notice Discord may not have created posts it once and starts nothing", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  world.discord.faultMessages(...unproven("failed"));
  await nativeRequestShown(world.world, worker);
  const settings = await discordSettingsWhen(world.factory, (current) =>
    current.delivery.problems.some(
      (problem) => problem.purpose === "attention" && problem.state === "unknown",
    ),
  );

  // Act
  const retried = await world.factory.retryChatDelivery({
    deliveryId: settings.delivery.problems[0]!.id,
    duplicateRiskAccepted: true,
  });

  // Assert
  assert(retried.ok, JSON.stringify(retried));
  const notice = await noticeCreated(world.discord);
  expectNoticePing(world.discord, notice);
  expect(await runsOf(world.factory)).toHaveLength(1);
  await discordSettingsWhen(world.factory, (current) => current.delivery.problems.length === 0);
});

it("Retry still delivers a notice without a ping if the requester lost Access while it waited", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { worker } = await chatStartedRun(world);
  world.discord.faultMessages(...unproven("failed"));
  await nativeRequestShown(world.world, worker);
  const settings = await discordSettingsWhen(world.factory, (current) =>
    current.delivery.problems.some((problem) => problem.purpose === "attention"),
  );
  await savedAccess(world.factory, [COLLABORATOR_ID], [world.project.id]);

  // Act
  const retried = await world.factory.retryChatDelivery({
    deliveryId: settings.delivery.problems[0]!.id,
    duplicateRiskAccepted: true,
  });

  // Assert
  assert(retried.ok, JSON.stringify(retried));
  const notice = await noticeCreated(world.discord);
  expect(notice.content).not.toContain(REQUESTER_MENTION);
  const posts = world.discord.requested("POST", MESSAGES);
  const initial = posts.at(-4)?.body;
  expect(initial).toEqual(
    expect.objectContaining({ nonce: expect.any(String), enforce_nonce: true }),
  );
  expect(posts.at(-1)?.body).toEqual(
    expect.objectContaining({
      nonce: (initial as { nonce: string }).nonce,
      enforce_nonce: true,
      content: notice.content,
      allowed_mentions: { parse: [] },
    }),
  );
});

it("a reply identifies the Run when the attention notice's message ID arrived after revocation and regrant", async (c) => {
  // Arrange
  const world = await startingWorld(c);
  const { runId, card, ordinal } = await pausedAttentionCreate(world, "paused");
  await revokedNoticeCreate(world, runId, ordinal);
  world.discord.releaseMessages();
  const notice = await noticeCreated(world.discord);
  await messageShows(world.discord, card, /· 💤 Snoozed · /);
  world.model.script({ text: "Reading it." });
  const requests = world.model.requests.length;

  // Act
  world.discord.deliver(noticeReply(notice));

  // Assert
  await world.model.requested(requests + 1);
  expect(userEnvelopes(world.model, requests).at(-1)).toEqual(
    expect.objectContaining({ referencedRun: runId }),
  );
  expect(JSON.stringify(requestMessages(world.model, requests))).not.toContain(
    "has a T3 Code request",
  );
});

it("a reply to a catch-up identifies the Run but Read Run respects the current Project grant", async (c) => {
  // Arrange
  const world = await startingWorld(c, fanOutFlow);
  const { runId } = await mattersWhileOff(world);
  await turnedOn(world.factory, world.discord, 2);
  const notice = await noticeCreated(world.discord);
  const other = await addedProject({ f: world.factory, h: world.harness }, "other");
  await savedAccess(world.factory, [PARTICIPANT_ID, COLLABORATOR_ID], [other.id]);
  world.model.script(calls(readRun({ run: runId })), { text: "Not visible here." });
  const requests = world.model.requests.length;

  // Act
  world.discord.deliver(noticeReply(notice));

  // Assert
  await world.model.requested(requests + 2);
  expect(userEnvelopes(world.model, requests).at(-1)).toEqual(
    expect.objectContaining({ referencedRun: runId }),
  );
  expect(toolResults(world.model, requests + 1)).toEqual([
    expect.objectContaining({ error: "not_found" }),
  ]);
});
