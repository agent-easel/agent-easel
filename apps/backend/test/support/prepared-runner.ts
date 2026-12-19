import {
  singleWorkerFlow,
  type ReadyFlowShape,
  type ScenarioWorld,
  type SingleWorkerVariant,
} from "./scenarios.ts";
import { capturedConditionOutputUnwired } from "./condition-storage.ts";
import { assert, type TestContext } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import type { AgentEasel } from "../../src/index.ts";
import { loadConfiguration } from "../../src/config.ts";
import { startServer } from "../../src/server.ts";
import { writeReportingState } from "./reporting-home.ts";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { factoryHarness, seedTemplateDatabase } from "./factory.ts";
import { ControlledT3 } from "./controlled-t3.ts";
import { ControlledGit } from "./controlled-git.ts";
import { ControlledGitHub } from "./controlled-github.ts";

/** Disposable T3 state and harness home for a controlled, approved T3 and a controlled GitHub. */
async function preparedHomes(processHome: string) {
  const root = join(processHome, "neutral");
  await mkdir(root);
  const t3 = new ControlledT3();
  t3.connection.approve();
  const reportingStateDirectory = join(processHome, "reporting-state");
  const reportingHome = join(processHome, "codex-home");
  await mkdir(reportingStateDirectory);
  await mkdir(reportingHome);
  await writeReportingState(reportingStateDirectory, t3.connection.environmentId, reportingHome);
  return { root, t3, github: new ControlledGitHub(), reportingStateDirectory };
}

/** Connects T3, installs reporting, adds the project and saves the ready Flow: the single-worker
 * Flow in `shape`'s variant, or the one the ready Flow shape `shape` saves. */
async function readyFlow(
  f: AgentEasel,
  t3: ControlledT3,
  root: string,
  shape: SingleWorkerVariant | ReadyFlowShape = {},
) {
  await f.configureConnection({ endpoint: "http://127.0.0.1:3773/mcp" });
  const targets = await f.getReportingInstallations();
  assert(targets.ok);
  assert((await f.installReporting({ targetId: targets.value[0]!.id })).ok);
  const p = await f.addRepository({ path: root });
  assert(p.ok);
  const world = { factory: f, t3, projectId: p.value.id };
  const { agent, flow } =
    typeof shape === "function" ? await shape(world) : await singleWorkerFlow(world, shape);
  return {
    world,
    project: p.value,
    agent,
    flow,
    input: {
      requestId: "start-one",
      projectId: p.value.id,
      flowId: flow.id,
      input: "Improve search\nKeep it accessible.",
      title: "Improve search",
      titleProvenance: "automatic" as const,
      createdAt: "2026-11-07T08:00:00.000Z",
    },
  };
}

/** A ready Flow (the single-worker Flow in `shape`'s variant, or a ready Flow shape), with Factory
 * reporting installed beside the bridge. */
export async function prepared(
  c: TestContext,
  shape?: SingleWorkerVariant | ReadyFlowShape,
  { discordApiUrl }: { discordApiUrl?: string } = {},
) {
  const h = await factoryHarness(c);
  const { root, t3, github, reportingStateDirectory } = await preparedHomes(h.processHome);
  const options = {
    t3,
    github,
    reportingStateDirectory,
    connectionRetryMs: 60_000,
    ...(discordApiUrl ? { discordApiUrl } : {}),
  };
  const f = await h.open(options);
  c.onTestFinished(() => f.close());
  const ready = await readyFlow(f, t3, root, shape);
  const result = {
    h,
    f,
    t3,
    git: h.git,
    github,
    ...ready,
    /**
     * Closes the backend, unwires Condition `blockId`'s output `exitId` from the captured revision
     * and reopens the same database, as a Run captured before Condition outputs had to be
     * connected. `f` and `world` then act on the reopened backend.
     */
    async reopenWithCapturedOutputUnwired(blockId: string, exitId: string) {
      await result.f.close();
      capturedConditionOutputUnwired(h.databasePath, blockId, exitId);
      await reopen();
    },
    async reopen() {
      await result.f.close();
      await reopen();
    },
    async reopenWithDatabase(change: (databasePath: string) => void) {
      await result.f.close();
      change(h.databasePath);
      await reopen();
    },
  };
  async function reopen() {
    const reopened = await h.open(options);
    c.onTestFinished(() => reopened.close());
    result.f = reopened;
    (ready.world as { factory: ScenarioWorld["factory"] }).factory = reopened;
  }
  return result;
}

/**
 * The ready Flow (as `prepared` takes it) on backend services in the test's scope, so TestClock
 * drives their time. Setup and scenario steps run through a Promise view of the same operations on
 * the test's runtime, so they read the same clock. `connectionRetryMs` also paces the periodic
 * reconcile, so a long one leaves only scheduled work to the clock.
 */
export function preparedService(
  c: TestContext,
  shape?: SingleWorkerVariant | ReadyFlowShape,
  {
    connectionRetryMs = 60_000,
    discordApiUrl,
  }: { readonly connectionRetryMs?: number; readonly discordApiUrl?: string } = {},
) {
  return Effect.gen(function* () {
    const h = yield* Effect.promise(() => factoryHarness(c));
    const { root, t3, github, reportingStateDirectory } = yield* Effect.promise(() =>
      preparedHomes(h.processHome),
    );
    const testScope = yield* Effect.scope;
    /** Opens the backend in its own scope inside the test's, so a test can close it and open the
     * recovery owner of the same database on the same clock. */
    const open = Effect.gen(function* () {
      const scope = yield* Scope.fork(testScope);
      const service = yield* h
        .service({
          t3,
          github,
          reportingStateDirectory,
          connectionRetryMs,
          ...(discordApiUrl === undefined ? {} : { discordApiUrl }),
        })
        .pipe(Scope.provide(scope));
      return { factory: service, close: Scope.close(scope, Exit.void) };
    });
    const { factory, close } = yield* open;
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const promisedAll = (operations: object) =>
      new Proxy(
        {},
        {
          get:
            (_, name: string) =>
            (...args: unknown[]) =>
              runPromise(
                (operations as Record<string, (...args: unknown[]) => Effect.Effect<unknown>>)[
                  name
                ]!(...args),
              ),
        },
      );
    const operations = promisedAll(factory) as Record<string, unknown>;
    const runtime = promisedAll(factory.runtime);
    const promised = new Proxy(operations, {
      get: (target, name: string) => (name === "runtime" ? runtime : target[name]),
    }) as unknown as AgentEasel;
    const ready = yield* Effect.promise(() => readyFlow(promised, t3, root, shape));
    return {
      h,
      factory,
      close,
      reopen: Effect.map(open, (opened) => opened.factory),
      t3,
      github,
      ...ready,
    };
  });
}

/** The ready Flow on a listening backend, whose Factory MCP endpoint harnesses call. */
export async function preparedServer(c: TestContext) {
  const h = await factoryHarness(c);
  const { root, t3, reportingStateDirectory } = await preparedHomes(h.processHome);
  await seedTemplateDatabase(h.databasePath);
  const server = await startServer(
    await loadConfiguration({ FACTORY_HOME: h.processHome, FACTORY_PORT: "0" }),
    {
      t3,
      git: new ControlledGit(),
      reportingStateDirectory,
      uiDirectory: null,
      connectionRetryMs: 60_000,
    },
  );
  c.onTestFinished(() => server.close());
  const mcp = new URL(`http://127.0.0.1:${server.address.port}/mcp`);
  return { f: server.factory, t3, mcp, ...(await readyFlow(server.factory, t3, root)) };
}
