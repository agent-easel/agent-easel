import { Android, iOS } from "nitro-core";
import type { ImageLoader, View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/NativeButton";

export type ButtonKind =
  | "primary"
  | "secondary"
  | "small"
  | "plain"
  | "icon"
  | "chip"
  | "floating"
  | "menu";

export interface ButtonOption {
  id: string;
  label: string;
}

@Android({
  language: "kotlin",
  implementation: { className: "HybridNativeButton" },
})
@iOS({
  language: "swift",
  implementation: { className: "HybridNativeButton" },
})
export declare class NativeButton extends View {
  public constructor(kind: ButtonKind);
  label: string;
  sfSymbol: string | undefined;
  icon: ImageLoader | undefined;
  iconTrailing: boolean;
  tintColor: number | undefined;
  enabled: boolean;
  selected: boolean;
  options: ButtonOption[];
  selectedOption: string | undefined;
  onPress?: () => void;
  onOption?: (id: string) => void;
}
