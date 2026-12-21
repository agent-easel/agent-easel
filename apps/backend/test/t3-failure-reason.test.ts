import { expect, it } from "@effect/vitest";
import { readExecutionFailureReason } from "../src/t3/failure-reason.ts";

const CYBER_TEXT =
  "This content was flagged for possible cybersecurity risk. If this seems wrong, try rephrasing your request.";

it("classifies a Provider error item on the exact failed runId as content-filter", async () => {
  // Arrange
  const page = {
    thread: { threadId: "thread-1" },
    items: [
      {
        itemId: "item-1",
        visibility: "local",
        sourceThreadId: "thread-1",
        type: "error",
        status: "failed",
        runId: "run-1",
        title: "Provider error",
        text: CYBER_TEXT,
      },
    ],
  };

  // Act
  const reason = await readExecutionFailureReason(async () => page, "thread-1", "run-1");

  // Assert
  expect(reason).toBe("content-filter");
});

it("classifies structured failure.code cyberPolicy as content-filter", async () => {
  // Arrange
  const page = {
    thread: { threadId: "thread-1" },
    items: [
      {
        itemId: "item-1",
        visibility: "local",
        sourceThreadId: "thread-1",
        type: "error",
        status: "failed",
        runId: "run-1",
        title: "Provider error",
        text: "Blocked by provider policy.",
        failure: { code: "cyberPolicy" },
      },
    ],
  };

  // Act
  const reason = await readExecutionFailureReason(async () => page, "thread-1", "run-1");

  // Assert
  expect(reason).toBe("content-filter");
});

it("ignores messages that only quote the filter text", async () => {
  // Arrange
  const page = {
    thread: { threadId: "thread-1" },
    items: [
      {
        itemId: "item-1",
        visibility: "local",
        sourceThreadId: "thread-1",
        type: "assistant_message",
        status: "completed",
        runId: "run-1",
        title: null,
        text: `Quoted error: ${CYBER_TEXT}`,
      },
      {
        itemId: "item-2",
        visibility: "local",
        sourceThreadId: "thread-1",
        type: "error",
        status: "failed",
        runId: "run-1",
        title: "Provider error",
        text: "Upstream 502 Bad Gateway",
      },
    ],
  };

  // Act
  const reason = await readExecutionFailureReason(async () => page, "thread-1", "run-1");

  // Assert
  expect(reason).toBeNull();
});

it("ignores a content-filter error item from another runId or another thread", async () => {
  // Arrange
  const page = {
    thread: { threadId: "thread-1" },
    items: [
      {
        itemId: "item-other-run",
        visibility: "local",
        sourceThreadId: "thread-1",
        type: "error",
        status: "failed",
        runId: "run-older",
        title: "Provider error",
        text: CYBER_TEXT,
      },
      {
        itemId: "item-child-thread",
        visibility: "local",
        sourceThreadId: "thread-subagent",
        type: "error",
        status: "failed",
        runId: "run-1",
        title: "Provider error",
        text: CYBER_TEXT,
      },
    ],
  };

  // Act
  const reason = await readExecutionFailureReason(async () => page, "thread-1", "run-1");

  // Assert
  expect(reason).toBeNull();
});

it("returns null when the thread activity read throws or returns invalid data", async () => {
  // Arrange
  const unavailable = async () => {
    throw new Error("T3 unavailable");
  };
  const invalid = async () => ({ thread: { threadId: "other-thread" }, items: [] });

  // Act
  const reasons = await Promise.all(
    [unavailable, invalid].map((read) => readExecutionFailureReason(read, "thread-1", "run-1")),
  );

  // Assert
  expect(reasons).toEqual([null, null]);
});

it("rejects provider errors without local worker provenance", async () => {
  // Arrange
  const error = {
    type: "error",
    status: "failed",
    runId: "turn",
    title: "Provider error",
    text: CYBER_TEXT,
  };
  const items = [
    { ...error, visibility: "local" },
    ...["inherited", "synthetic", undefined].map((visibility) => ({
      ...error,
      visibility,
      sourceThreadId: "worker",
    })),
  ];

  // Act
  const reason = await readExecutionFailureReason(
    async () => ({ thread: { threadId: "worker" }, items }),
    "worker",
    "turn",
  );

  // Assert
  expect(reason).toBeNull();
});
