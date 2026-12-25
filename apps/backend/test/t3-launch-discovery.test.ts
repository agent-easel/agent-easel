import { expect, it } from "@effect/vitest";
import { discoverLaunches } from "../src/t3/launch-discovery.ts";

const title = "AgentEasel #1 · 1 Entry";

function execution() {
  return {
    runId: "execution-1",
    providerInstanceId: "codex-main",
    model: "gpt-6.1-sol",
    status: "running",
  };
}

function thread(fields: Record<string, unknown>) {
  return {
    threadId: "thread-1",
    title,
    projectId: "project-1",
    workspaceRoot: "/repo",
    interactionMode: "default",
    providerInstanceId: "codex-main",
    model: "gpt-6.1-sol",
    options: { reasoning: "low" },
    recentRuns: [execution()],
    ...fields,
  };
}

function listedThreads(threads: unknown[], read: () => unknown = () => thread({})) {
  return async (name: string) =>
    name === "t3_thread_list" ? { projectId: "project-1", threads, nextCursor: null } : read();
}

it("a listed worker keeps the parent proved by its thread read", async () => {
  // Arrange
  const listed = thread({});
  let reads = 0;
  const call = listedThreads([listed], () => {
    reads += 1;
    return thread({ parentThreadId: "parent-9" });
  });

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(reads).toBe(1);
  expect(found).toMatchObject({
    available: true,
    candidates: [{ parentThreadId: "parent-9" }],
  });
});

it("a listed worker with no parent in the list or the thread read stays unresolved", async () => {
  // Arrange
  const call = listedThreads([thread({})]);

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(found).toEqual({ available: false });
});

it("a non-string parent withholds the launch search", async () => {
  // Arrange
  let reads = 0;
  const call = listedThreads([thread({ parentThreadId: 4 })], () => {
    reads += 1;
    return thread({ parentThreadId: null });
  });

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(reads).toBe(0);
  expect(found).toEqual({ available: false });
});

it("an explicit top-level parent in the list is accepted without another read", async () => {
  // Arrange
  let reads = 0;
  const call = listedThreads([thread({ parentThreadId: null })], () => {
    reads += 1;
    return thread({ parentThreadId: "parent-9" });
  });

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(reads).toBe(0);
  expect(found).toMatchObject({
    available: true,
    candidates: [{ parentThreadId: null }],
  });
});

it("a listed null worktree stays a project-checkout candidate", async () => {
  // Arrange
  let reads = 0;
  const call = listedThreads([thread({ parentThreadId: null, workspaceRoot: null })], () => {
    reads += 1;
    return thread({ parentThreadId: null, workspaceRoot: "/other" });
  });

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(reads).toBe(0);
  expect(found).toMatchObject({
    available: true,
    candidates: [{ workspaceRoot: null, parentThreadId: null }],
  });
});

it("a non-string workspace withholds the launch search", async () => {
  // Arrange
  let reads = 0;
  const call = listedThreads([thread({ parentThreadId: null, workspaceRoot: 4 })], () => {
    reads += 1;
    return thread({ parentThreadId: null });
  });

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(reads).toBe(0);
  expect(found).toEqual({ available: false });
});

it("a nested thread read supplies the project, parent, workspace and branch the list omitted", async () => {
  // Arrange
  let reads = 0;
  const call = listedThreads(
    [
      {
        threadId: "thread-1",
        title,
        interactionMode: "default",
        providerInstanceId: "codex-main",
        model: "gpt-6.1-sol",
        options: { reasoning: "low" },
        recentRuns: [execution()],
      },
    ],
    () => {
      reads += 1;
      return {
        thread: {
          threadId: "thread-1",
          title,
          projectId: "project-from-thread",
          parentThreadId: null,
          worktreePath: "/repo",
          branch: "factory/run-1",
          providerInstanceId: "codex-main",
          model: "gpt-6.1-sol",
        },
        recentRuns: [execution()],
      };
    },
  );

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(reads).toBe(1);
  expect(found).toMatchObject({
    available: true,
    candidates: [
      {
        projectId: "project-from-thread",
        parentThreadId: null,
        workspaceRoot: "/repo",
        branch: "factory/run-1",
      },
    ],
  });
});

it("a null worktree in a nested thread read is the project checkout", async () => {
  // Arrange
  const { workspaceRoot: _workspace, ...listed } = thread({ parentThreadId: null });
  const call = listedThreads([listed], () => ({ thread: { ...listed, worktreePath: null } }));

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(found).toMatchObject({ available: true, candidates: [{ workspaceRoot: null }] });
});

it("a workspace missing from the list and the thread read withholds the launch search", async () => {
  // Arrange
  const { workspaceRoot: _workspace, ...listed } = thread({ parentThreadId: null });
  const call = listedThreads([listed], () => ({ thread: listed }));

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(found).toEqual({ available: false });
});

it("a missing project id stays unproven when the thread read also omits it", async () => {
  // Arrange
  const call = listedThreads(
    [
      {
        threadId: "thread-1",
        title,
        parentThreadId: null,
        workspaceRoot: "/repo",
        interactionMode: "default",
        providerInstanceId: "codex-main",
        model: "gpt-6.1-sol",
        options: { reasoning: "low" },
        recentRuns: [execution()],
      },
    ],
    () => thread({ projectId: undefined }),
  );

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(found).toEqual({ available: false });
});

it("a non-string project id withholds the launch search", async () => {
  // Arrange
  let reads = 0;
  const call = listedThreads([thread({ projectId: 4, parentThreadId: null })], () => {
    reads += 1;
    return thread({ projectId: "project-1" });
  });

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(reads).toBe(0);
  expect(found).toEqual({ available: false });
});

it("another titled thread that omits its parent does not withhold a proved worker", async () => {
  // Arrange
  const call = listedThreads([
    thread({ threadId: "thread-other", title: "Other" }),
    thread({ parentThreadId: null }),
  ]);

  // Act
  const found = await discoverLaunches(call, "project-1", title);

  // Assert
  expect(found).toMatchObject({
    available: true,
    candidates: [{ threadId: "thread-1", parentThreadId: null }],
  });
});
