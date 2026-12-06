import { createServer } from "node:http";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfiguration } from "../../apps/backend/src/config.ts";
import { startServer } from "../../apps/backend/src/server.ts";
import { ControlledGit } from "../../apps/backend/test/support/controlled-git.ts";
import { ControlledGitHub } from "../../apps/backend/test/support/controlled-github.ts";
import { ControlledT3 } from "../../apps/backend/test/support/controlled-t3.ts";
import { seedTemplateDatabase } from "../../apps/backend/test/support/factory.ts";
import { writeReportingState } from "../../apps/backend/test/support/reporting-home.ts";
import {
  endingFlow,
  resultReported,
  settled,
  singleWorkerFlow,
  workerAtWork,
  workerHandle,
  workingReportedIdle,
} from "../../apps/backend/test/support/scenarios.ts";
import { stopOnSignal } from "./stop-on-signal.ts";
import { PHONE_RUNS, phoneRunSeed } from "./phone-world-shared.ts";

const home = await mkdtemp(join(tmpdir(), "factory-phone-world-"));
const reportingStateDirectory = join(home, "reporting-state");
const reportingHome = join(home, "codex-home");
const repository = join(home, "atlas");
await mkdir(reportingStateDirectory);
await mkdir(reportingHome);
await mkdir(repository);

const t3 = new ControlledT3();
t3.connection.approve();
await writeReportingState(reportingStateDirectory, t3.connection.environmentId, reportingHome);

const config = await loadConfiguration({
  FACTORY_HOME: home,
  FACTORY_PORT: "0",
  FACTORY_REMOTE_ACCESS: "1",
  FACTORY_REMOTE_HOST: "127.0.0.1",
  FACTORY_REMOTE_PORT: "0",
});
await seedTemplateDatabase(config.databasePath);
const server = await startServer(config, {
  t3,
  git: new ControlledGit(),
  github: new ControlledGitHub(),
  reportingStateDirectory,
  uiDirectory: null,
  connectionRetryMs: 1000,
  applicationVersion: "9.0.0",
});
const factory = server.factory;
const taken = <A>(
  step: string,
  result: { ok: true; value: A } | { ok: false; error: { message: string } },
): A => {
  if (!result.ok) throw new Error(`${step}: ${result.error.message}`);
  return result.value;
};
await factory.configureConnection({ endpoint: "http://127.0.0.1:3773/mcp" });
const targets = taken("reporting targets", await factory.getReportingInstallations());
await factory.installReporting({ targetId: targets[0]!.id });
const project = taken("add the project", await factory.addRepository({ path: repository }));
const context = { factory, t3, projectId: project.id };
const { flow } = await endingFlow("optional")(context);
const { flow: quietFlow } = await singleWorkerFlow(context);

const runIdByKey = new Map<string, string>();
for (const seed of PHONE_RUNS) {
  const seededInto = seed.state === "stopped" ? quietFlow : flow;
  const worker = await workerAtWork(context, phoneRunSeed(project.id, seededInto.id, seed));
  runIdByKey.set(seed.key, worker.runId);
  if (seed.state === "asking")
    await workingReportedIdle(context, worker, "Which label should the button use?");
  if (seed.state === "settled")
    await resultReported(context, worker, { message: "Merged the change; PR #41 is closed." });
  if (seed.state === "stopped") await settled(context, await resultReported(context, worker, {}));
}

async function readBody(request: import("node:http").IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text === "" ? {} : (JSON.parse(text) as Record<string, string>);
}

const control = createServer((request, response) => {
  void (async () => {
    const key = (request.url ?? "").split("/").pop() ?? "";
    const runId = runIdByKey.get(key);
    if (!runId) {
      response.writeHead(404).end();
      return;
    }
    const body = await readBody(request);
    const worker = workerHandle(
      context,
      taken("read the Run", await factory.getRun(runId)),
      "worker",
    );
    await resultReported(context, worker, {
      message: body.message ?? "Merged the change; the branch is clean.",
    });
    response.writeHead(204).end();
  })().catch((error: unknown) => {
    response.writeHead(500, { "content-type": "text/plain" }).end(String(error));
  });
});
await new Promise<void>((resolve) => control.listen(0, "127.0.0.1", resolve));
const controlPort = (control.address() as { port: number }).port;
const remote = server.remoteAccess.address();
if (!remote) throw new Error("The phone world's remote access listener did not start.");

process.stdout.write(
  `phone-world-host ready ${JSON.stringify({
    hostPort: server.address.port,
    remotePort: remote.port,
    controlPort,
    runs: Object.fromEntries(runIdByKey),
  })}\n`,
);

stopOnSignal(async () => {
  control.close();
  await server.close();
  await rm(home, { recursive: true, force: true });
}, "Phone world shutdown failed.");
