import { Android, iOS, type HybridObject } from "nitro-core";
import type {
  PickedImage,
  PinnedBytesResponse,
  PinnedRequest,
  PinnedResponse,
  StoredConnection,
} from "./PinnedExchange";

export * from "#nitro/DeviceAccess";

@Android({
  language: "kotlin",
  implementation: { className: "HybridDeviceAccess" },
})
@iOS({
  language: "swift",
  implementation: { className: "HybridDeviceAccess" },
})
export declare class DeviceAccess extends HybridObject {
  static readonly deviceLabel: string;
  static presentedFingerprint(origin: string): Promise<string>;
  static send(request: PinnedRequest): Promise<PinnedResponse>;
  static sendBinary(request: PinnedRequest, body?: ArrayBuffer): Promise<PinnedBytesResponse>;
  static pickImage(): Promise<PickedImage | undefined>;
  static stored(): Promise<StoredConnection | undefined>;
  static updateRecord(record: string): Promise<boolean>;
  static forget(): Promise<void>;
  static readLocal(key: string): string | undefined;
  static writeLocal(key: string, value: string): void;
  static readOffline(key: string): Promise<string | undefined>;
  static writeOffline(key: string, value: string): Promise<void>;
  static copyText(text: string): void;
  static copiedText(): string | undefined;
  static takeLink(): string | undefined;
  static setLinkListener(listener: ((link: string) => void) | undefined): void;
}
