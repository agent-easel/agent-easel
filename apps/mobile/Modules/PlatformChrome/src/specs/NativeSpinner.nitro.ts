import { Android, iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/NativeSpinner";

@Android({
  language: "kotlin",
  implementation: { className: "HybridNativeSpinner" },
})
@iOS({
  language: "swift",
  implementation: { className: "HybridNativeSpinner" },
})
export declare class NativeSpinner extends View {
  public constructor();
  color: number;
}
