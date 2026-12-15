import { Android, iOS } from "nitro-core";
import type { View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/NativeSegmentedControl";

export interface SegmentOption {
  id: string;
  label: string;
}

@Android({
  language: "kotlin",
  implementation: { className: "HybridNativeSegmentedControl" },
})
@iOS({
  language: "swift",
  implementation: { className: "HybridNativeSegmentedControl" },
})
export declare class NativeSegmentedControl extends View {
  public constructor();
  segments: SegmentOption[];
  selectedId: string;
  onSelect?: (id: string) => void;
}
