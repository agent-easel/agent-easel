import { Android, iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/NativeDashedBorder";

@Android({
  language: "kotlin",
  implementation: { className: "HybridNativeDashedBorder" },
})
@iOS({
  language: "swift",
  implementation: { className: "HybridNativeDashedBorder" },
})
export declare class NativeDashedBorder extends View {
  public constructor();
  color: number;
  strokeWidth: number;
  strokeRadius: number;
  dashLength: number;
  gapLength: number;
}
