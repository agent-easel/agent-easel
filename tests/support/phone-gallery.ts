import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { promisify } from "node:util";
import { sha256Hex, solidPng } from "../../apps/backend/test/support/scenarios.ts";

const execFileAsync = promisify(execFile);

export const PHONE_PHOTO = solidPng(40, 180, 90);

const adb = (deviceId: string, args: readonly string[]) =>
  execFileAsync("adb", ["-s", deviceId, ...args]);

const ciAlreadyImportedPhotoIntoSimulator = async (deviceId: string, photoPath: string) =>
  process.env.E2E_IOS_GALLERY_PHOTO === `${deviceId}:${sha256Hex(await readFile(photoPath))}`;

export const putPhotoInPhoneGallery = async (
  platform: string,
  deviceId: string,
  photoPath: string,
) => {
  if (platform === "ios") {
    if (await ciAlreadyImportedPhotoIntoSimulator(deviceId, photoPath)) return;
    await execFileAsync("xcrun", ["simctl", "addmedia", deviceId, photoPath]);
    return;
  }
  const onDevice = `/sdcard/DCIM/${basename(photoPath)}`;
  await adb(deviceId, ["push", photoPath, onDevice]);
  await adb(deviceId, [
    "shell",
    "am",
    "broadcast",
    "-a",
    "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
    "-d",
    `file://${onDevice}`,
  ]);
};

const writePhotoForCiImport = (path: string) => writeFile(path, PHONE_PHOTO);

if (import.meta.main) await writePhotoForCiImport(process.argv[2]!);
