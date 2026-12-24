import { Android, iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/NativePressable";

@Android({
  language: "kotlin",
  implementation: { className: "HybridNativePressable" },
})
@iOS({
  language: "swift",
  implementation: { className: "HybridNativePressable" },
})
export declare class NativePressable extends View {
  public constructor();
  onPress?: () => void;
}
