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
import type { ScenarioWorld } from "../../apps/backend/test/support/scenarios.ts";
import { requireSuccess } from "../../scripts/dev/seed-support.ts";
import { stopOnSignal } from "./stop-on-signal.ts";

type PhoneServer = Awaited<ReturnType<typeof startServer>>;

export interface PhoneFixture {
  readonly home: string;
  readonly t3: ControlledT3;
  readonly projectId: string;
  readonly reportingStateDirectory: string;
  server: PhoneServer;
  factory: PhoneServer["factory"];
  context: ScenarioWorld;
}

interface PhonePorts {
  readonly host: number;
  readonly remote: number;
}

const phoneConfig = (home: string, ports: PhonePorts) =>
  loadConfiguration({
    FACTORY_HOME: home,
    FACTORY_PORT: String(ports.host),
    FACTORY_REMOTE_ACCESS: "1",
    FACTORY_REMOTE_HOST: "127.0.0.1",
    FACTORY_REMOTE_PORT: String(ports.remote),
  });

const serverDependencies = (t3: ControlledT3, reportingStateDirectory: string) => ({
  t3,
  git: new ControlledGit(),
  github: new ControlledGitHub(),
  reportingStateDirectory,
  uiDirectory: null,
  connectionRetryMs: 1000,
  applicationVersion: "9.0.0",
});

export async function stopPhoneServer(fixture: PhoneFixture): Promise<PhonePorts> {
  const ports = {
    host: fixture.server.address.port,
    remote: fixture.server.remoteAccess.address()?.port ?? 0,
  };
  await fixture.server.close();
  return ports;
}

export async function restartPhoneServer(fixture: PhoneFixture, ports: PhonePorts) {
  const server = await startServer(
    await phoneConfig(fixture.home, ports),
    serverDependencies(fixture.t3, fixture.reportingStateDirectory),
  );
  fixture.server = server;
  fixture.factory = server.factory;
  fixture.context = { factory: server.factory, t3: fixture.t3, projectId: fixture.projectId };
}

export async function startPhoneFixture(
  prefix: string,
  clock?: import("../../apps/backend/src/server.ts").ServerOptions["clock"],
): Promise<PhoneFixture> {
  const home = await mkdtemp(join(tmpdir(), prefix));
  const reportingStateDirectory = join(home, "reporting-state");
  const reportingHome = join(home, "codex-home");
  const repository = join(home, "atlas");
  await mkdir(reportingStateDirectory);
  await mkdir(reportingHome);
  await mkdir(repository);

  const t3 = new ControlledT3();
  t3.connection.approve();
  await writeReportingState(reportingStateDirectory, t3.connection.environmentId, reportingHome);

  const config = await phoneConfig(home, { host: 0, remote: 0 });
  await seedTemplateDatabase(config.databasePath);
  const server = await startServer(config, {
    ...serverDependencies(t3, reportingStateDirectory),
    ...(clock ? { clock } : {}),
  });
  const factory = server.factory;
  await factory.configureConnection({ endpoint: "http://127.0.0.1:3773/mcp" });
  const targets = requireSuccess(await factory.getReportingInstallations());
  await factory.installReporting({ targetId: targets[0]!.id });
  const project = requireSuccess(await factory.addRepository({ path: repository }));
  return {
    home,
    server,
    factory,
    t3,
    reportingStateDirectory,
    projectId: project.id,
    context: { factory, t3, projectId: project.id },
  };
}

export interface PhoneControl {
  readonly port: number;
  close(): void;
}

export async function startPhoneControl(
  runs: Readonly<Record<string, string>>,
  act: (runId: string, body: Record<string, string>) => Promise<void>,
  commands: Readonly<Record<string, () => Promise<void>>> = {},
): Promise<PhoneControl> {
  const server = createServer((request, response) => {
    void (async () => {
      const key =
        (request.url ?? "")
          .split("/")
          .filter((part) => part !== "")
          .pop() ?? "";
      const command = commands[key];
      if (command) {
        await command();
        response.writeHead(204).end();
        return;
      }
      const runId = runs[key];
      if (!runId) {
        response.writeHead(404).end();
        return;
      }
      await act(runId, await readPhoneControlBody(request));
      response.writeHead(204).end();
    })().catch((error: unknown) => {
      response.writeHead(500, { "content-type": "text/plain" }).end(String(error));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as { port: number }).port, close: () => server.close() };
}

async function readPhoneControlBody(
  request: import("node:http").IncomingMessage,
): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text === "" ? {} : (JSON.parse(text) as Record<string, string>);
}

export function announcePhoneFixture(
  readyMarker: string,
  server: PhoneServer,
  control: PhoneControl,
  runs: Readonly<Record<string, string>>,
  listenerMissing: string,
  extra: Record<string, unknown> = {},
): void {
  const remote = server.remoteAccess.address();
  if (!remote) throw new Error(listenerMissing);
  process.stdout.write(
    `${readyMarker}${JSON.stringify({
      hostPort: server.address.port,
      remotePort: remote.port,
      controlPort: control.port,
      runs,
      ...extra,
    })}\n`,
  );
}

export function stopPhoneFixture(fixture: PhoneFixture, control: PhoneControl, failure: string) {
  stopOnSignal(async () => {
    control.close();
    await fixture.server.close();
    await rm(fixture.home, { recursive: true, force: true });
  }, failure);
}
