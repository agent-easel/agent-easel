import { NitroModules } from "nitro-core";
import {
  processColor,
  registerView,
  viewPropsSetters,
  type ColorValue,
  type SharedViewProps,
} from "nitro-ui-renderer";
import type { NativeSpinner as NativeSpinnerSpec } from "./specs/NativeSpinner.nitro";

const NativeSpinner = NitroModules.getHybridClass<typeof NativeSpinnerSpec>(
  "app.platformchrome.NativeSpinner",
);

export interface SpinnerProps extends SharedViewProps {
  color: ColorValue;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    PlatformChromeSpinner: { view: NativeSpinnerSpec; props: SpinnerProps };
  }
}

export const Spinner = registerView("PlatformChromeSpinner", () => new NativeSpinner(), {
  ...viewPropsSetters,
  color: (view: NativeSpinnerSpec, color: ColorValue) => {
    view.color = processColor(color);
  },
});
