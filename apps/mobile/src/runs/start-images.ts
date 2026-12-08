import { runOperations, type RunImage } from "@agent-easel/contracts";
import { imageSignatureMime } from "@agent-easel/domain-validation";
import type { ServerAccess } from "../access/server-access.ts";
import { callPaired, callPairedBytes } from "../access/paired-client.ts";

export interface ChosenImage {
  readonly name: string;
  readonly sha256: string;
  readonly data: Uint8Array;
}

export class UnusableImage extends Error {
  constructor() {
    super("That file is not an image this host can take.");
  }
}

export async function stageChosenImage(
  access: ServerAccess,
  image: ChosenImage,
  imageId: string,
): Promise<RunImage> {
  const mimeType = imageSignatureMime(image.data);
  if (!mimeType) throw new UnusableImage();
  const staged = await callPaired(access, runOperations.stageRunImage, {
    values: [image.sha256],
    input: { mimeType, data: image.data },
  });
  return {
    imageId,
    sha256: image.sha256,
    name: image.name,
    mimeType: staged.mimeType,
    sizeBytes: staged.sizeBytes,
  };
}

export function readStagedImage(access: ServerAccess, sha256: string): Promise<Uint8Array> {
  return callPairedBytes(access, runOperations.getRunImage, { values: [sha256] });
}

export async function restageRunImage(access: ServerAccess, image: RunImage): Promise<RunImage> {
  const data = await readStagedImage(access, image.sha256);
  await callPaired(access, runOperations.stageRunImage, {
    values: [image.sha256],
    input: { mimeType: image.mimeType, data },
  });
  return image;
}
