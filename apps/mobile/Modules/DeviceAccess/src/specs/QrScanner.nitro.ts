import { Android, iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/QrScanner";

export type ScannerStatus = "starting" | "running" | "denied" | "unavailable";

@Android({
  language: "kotlin",
  implementation: { className: "HybridQrScanner" },
})
@iOS({
  language: "swift",
  implementation: { className: "HybridQrScanner" },
})
export declare class QrScanner extends View {
  public constructor();
  active: boolean;
  onCode?: (code: string) => void;
  onStatus?: (status: ScannerStatus) => void;
}
