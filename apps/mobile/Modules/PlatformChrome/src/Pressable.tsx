import { NitroModules } from "nitro-core";
import { registerView, viewPropsSetters, type SharedViewProps } from "nitro-ui-renderer";
import type { NativePressable as NativePressableSpec } from "./specs/NativePressable.nitro";

const NativePressable = NitroModules.getHybridClass<typeof NativePressableSpec>(
  "app.platformchrome.NativePressable",
);

export interface PressableProps extends SharedViewProps {
  onPress: () => void;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    PlatformChromePressable: { view: NativePressableSpec; props: PressableProps };
  }
}

export const Pressable = registerView("PlatformChromePressable", () => new NativePressable(), {
  ...viewPropsSetters,
  onPress: (view: NativePressableSpec, onPress: () => void) => {
    view.onPress = onPress;
  },
});
