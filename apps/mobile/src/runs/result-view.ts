import type { RunDetail, RunPullRequest, RunResult } from "@agent-easel/contracts";

export interface ResultArtefact {
  readonly label: string;
  readonly value: string;
  readonly url: string | null;
}

export type ResultViewState = "reached" | "not-yet" | "not-reached" | "none";

export interface ResultView {
  readonly state: ResultViewState;
  readonly title: string;
  readonly body: string | null;
  readonly flag: string | null;
  readonly copyText: string | null;
  readonly artefacts: readonly ResultArtefact[];
  readonly openUrl: string | null;
  readonly at: string | null;
}

const runResultState = (run: RunDetail): ResultViewState => {
  if (run.result) return "reached";
  if (!run.definitions.flow.graph.finish?.endings.length) return "none";
  return run.lifecycle === "active" && run.gateOpen ? "not-yet" : "not-reached";
};

const pullRequestValue = (pr: RunPullRequest) =>
  pr.state ? `#${pr.number} · ${pr.state}` : `#${pr.number}`;

const dedupe = <T extends { readonly updatedAt: string }>(
  items: readonly T[],
  keyOf: (item: T) => string,
) => {
  const seen = new Map<string, T>();
  for (const item of [...items].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
    const key = keyOf(item);
    if (!seen.has(key)) seen.set(key, item);
  }
  return [...seen.values()];
};

const missingOutput = (run: RunDetail, result: RunResult) => {
  const ending = run.definitions.flow.graph.finish?.endings.find(
    (item) => item.id === result.endingId,
  );
  const author =
    run.blocks.find((block) => block.blockId === result.authorBlockId)?.name ?? "A Block";
  return `Ending ${result.endingName} requires ${ending?.outputDescription || "an output"}; ${author} sent no message.`;
};

const workerLink = (run: RunDetail, result: RunResult) =>
  run.blocks.find((block) => block.blockId === result.authorBlockId)?.link ??
  run.blocks.find((block) => block.blockId === result.sourceBlockId)?.link ??
  null;

export function resultView(run: RunDetail): ResultView {
  const state = runResultState(run);
  if (state === "none") {
    return {
      state,
      title: "No endings",
      body: "This Flow has no endings, so a Run of it never reports a result.",
      flag: null,
      copyText: null,
      artefacts: [],
      openUrl: null,
      at: null,
    };
  }
  if (state !== "reached") {
    const copy: readonly [string, string] =
      state === "not-yet"
        ? ["No result yet", "The Run ends when a branch reaches an ending."]
        : ["No result", "The Run ended without reaching an ending."];
    return {
      state,
      title: copy[0],
      body: copy[1],
      flag: null,
      copyText: null,
      artefacts: [],
      openUrl: null,
      at: null,
    };
  }
  const result = run.result!;
  const workers = dedupe(run.repositories, (worker) => `${worker.blockId}/${worker.threadId}`);
  const pullRequests = workers.flatMap((worker) =>
    dedupe(
      worker.pullRequests.map((pr) => ({ ...pr, updatedAt: worker.updatedAt })),
      (pr) => pr.url,
    ),
  );
  const branches = dedupe(
    workers.filter((worker) => worker.branch),
    (worker) => worker.branch!,
  );
  return {
    state,
    title: result.endingName,
    body: result.outputMissing ? missingOutput(run, result) : (result.output ?? null),
    flag: result.outputMissing ? "Output missing" : null,
    copyText: result.output,
    artefacts: [
      ...pullRequests.map((pr) => ({
        label: "Pull request",
        value: pullRequestValue(pr),
        url: pr.url,
      })),
      ...branches.map((worker) => ({ label: "Branch", value: worker.branch!, url: null })),
      { label: "Ending", value: result.endingName, url: null },
    ],
    openUrl: workerLink(run, result),
    at: result.acceptedAt,
  };
}
