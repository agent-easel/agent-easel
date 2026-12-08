import { DeviceAccess } from "app-deviceaccess";
import {
  runOperations,
  type RunDetail,
  type RunImage,
  type StartRunInput,
} from "@agent-easel/contracts";
import { decodeBase64 } from "../access/base64.ts";
import { nativeServerAccess } from "../access/native-server-access.ts";
import { callPaired } from "../access/paired-client.ts";
import { pairingScope } from "../access/pairing-scope.ts";
import { ImageBytesCache } from "./image-bytes.ts";
import { loadStartCatalog } from "./start-catalog.ts";
import { readStagedImage, restageRunImage, stageChosenImage } from "./start-images.ts";
import type { ChosenImage } from "./start-images.ts";

export const startCatalog = () => loadStartCatalog(nativeServerAccess);

export const stageImage = (image: ChosenImage, imageId: string) =>
  stageChosenImage(nativeServerAccess, image, imageId);

const imageBytes = new ImageBytesCache(pairingScope);

export const stagedImageBytes = (sha256: string) =>
  imageBytes.read(sha256, () => readStagedImage(nativeServerAccess, sha256));

export const restageImage = (image: RunImage) => restageRunImage(nativeServerAccess, image);

export const startRun = (request: StartRunInput): Promise<RunDetail> =>
  callPaired(nativeServerAccess, runOperations.startRun, { input: request });

export async function pickChosenImage(): Promise<ChosenImage | undefined> {
  const picked = await DeviceAccess.pickImage();
  if (picked === undefined) return undefined;
  return {
    name: picked.name,
    sha256: picked.sha256,
    data: decodeBase64(picked.data),
  };
}
