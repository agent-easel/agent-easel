import { Android, iOS } from "nitro-core";
import type { ImageLoader, View } from "nitro-ui-renderer/hybrids";

export * from "#nitro/NativeScreenHeader";

export type HeaderActionRole = "back" | "close" | "confirm";

export interface HeaderMenuItem {
  id: string;
  label: string;
  sfSymbol?: string;
  enabled?: boolean;
}

export interface HeaderAction {
  id: string;
  label: string;
  role?: HeaderActionRole;
  sfSymbol?: string;
  icon?: ImageLoader;
  tintColor?: number;
  enabled?: boolean;
  menu?: HeaderMenuItem[];
}

@Android({
  language: "kotlin",
  implementation: { className: "HybridNativeScreenHeader" },
})
@iOS({
  language: "swift",
  implementation: { className: "HybridNativeScreenHeader" },
})
export declare class NativeScreenHeader extends View {
  public constructor();
  title: string;
  largeTitle: boolean;
  tintColor: number | undefined;
  actions: HeaderAction[];
  navigation: HeaderAction | undefined;
  searchPlaceholder: string | undefined;
  onAction?: (id: string) => void;
  onSearch?: (query: string) => void;
}
