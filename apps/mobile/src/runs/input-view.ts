import type { RunDetail } from "@agent-easel/contracts";

export interface InputImageRow {
  readonly label: string;
  readonly name: string;
  readonly sha256: string;
  readonly sizeBytes: number;
}

export interface InputRowView {
  readonly label: string;
  readonly value: string;
  readonly accent: boolean;
}

export interface InputView {
  readonly prompt: string;
  readonly images: readonly InputImageRow[];
  readonly rows: readonly InputRowView[];
  readonly originUrl: string | null;
}

export interface InputViewOptions {
  readonly projectTitle: string | null;
  readonly time: (at: string) => string;
}

const imageLabel = (name: string, index: number) => `Image ${String(index + 1)}: ${name}`;

const originLabel = (repository: string, issueNumber: number) =>
  `Trigger · ${repository.slice(repository.indexOf("/") + 1)}#${String(issueNumber)}`;

export function inputView(run: RunDetail, options: InputViewOptions): InputView {
  const rows: InputRowView[] = [{ label: "Flow", value: run.flowName, accent: false }];
  if (options.projectTitle) {
    rows.push({ label: "Project", value: options.projectTitle, accent: false });
  }
  if (run.origin) {
    rows.push({
      label: "Started by",
      value: originLabel(run.origin.repository, run.origin.issueNumber),
      accent: true,
    });
  }
  rows.push({ label: "Started", value: options.time(run.startedAt), accent: false });
  return {
    prompt: run.input.trim(),
    images: run.images.map((image, index) => ({
      label: imageLabel(image.name, index),
      name: image.name,
      sha256: image.sha256,
      sizeBytes: image.sizeBytes,
    })),
    rows,
    originUrl: run.origin?.url ?? null,
  };
}
