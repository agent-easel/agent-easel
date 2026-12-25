import { NitroModules } from "nitro-core";
import {
  processColor,
  registerView,
  viewPropsSetters,
  type ColorValue,
  type SharedViewProps,
} from "nitro-ui-renderer";
import type { ImageLoader } from "nitro-ui-renderer/hybrids";
import type {
  ButtonKind,
  ButtonOption,
  NativeButton as NativeButtonSpec,
} from "./specs/NativeButton.nitro";

const NativeButton = NitroModules.getHybridClass<typeof NativeButtonSpec>(
  "app.platformchrome.NativeButton",
);

export type { ButtonOption };

interface NativeButtonProps extends SharedViewProps {
  kind: ButtonKind;
  label: string;
  sfSymbol: string | undefined;
  icon: ImageLoader | undefined;
  iconTrailing: boolean;
  tintColor: ColorValue | undefined;
  enabled: boolean;
  selected: boolean;
  options: ButtonOption[];
  selectedOption: string | undefined;
  onPress: (() => void) | undefined;
  onOption: ((id: string) => void) | undefined;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    PlatformChromeButton: { view: NativeButtonSpec; props: NativeButtonProps };
  }
}

const NativeButtonHost = registerView(
  "PlatformChromeButton",
  ({ kind }) => new NativeButton(kind),
  {
    ...viewPropsSetters,
    label: (view: NativeButtonSpec, label: string) => {
      view.label = label;
    },
    sfSymbol: (view: NativeButtonSpec, sfSymbol: string | undefined) => {
      view.sfSymbol = sfSymbol;
    },
    icon: (view: NativeButtonSpec, icon: ImageLoader | undefined) => {
      view.icon = icon;
    },
    iconTrailing: (view: NativeButtonSpec, iconTrailing: boolean) => {
      view.iconTrailing = iconTrailing;
    },
    tintColor: (view: NativeButtonSpec, color: ColorValue | undefined) => {
      view.tintColor = color === undefined ? undefined : processColor(color);
    },
    enabled: (view: NativeButtonSpec, enabled: boolean) => {
      view.enabled = enabled;
    },
    selected: (view: NativeButtonSpec, selected: boolean) => {
      view.selected = selected;
    },
    options: (view: NativeButtonSpec, options: ButtonOption[]) => {
      view.options = options;
    },
    selectedOption: (view: NativeButtonSpec, selectedOption: string | undefined) => {
      view.selectedOption = selectedOption;
    },
    onPress: (view: NativeButtonSpec, onPress: (() => void) | undefined) => {
      view.onPress = onPress;
    },
    onOption: (view: NativeButtonSpec, onOption: ((id: string) => void) | undefined) => {
      view.onOption = onOption;
    },
  },
);

const NO_OPTIONS: ButtonOption[] = [];

export interface PlatformButtonProps {
  readonly kind: ButtonKind;
  readonly label: string;
  readonly sfSymbol?: string;
  readonly icon?: ImageLoader;
  readonly iconTrailing?: boolean;
  readonly tintColor?: ColorValue;
  readonly enabled?: boolean;
  readonly selected?: boolean;
  readonly options?: readonly ButtonOption[];
  readonly selectedOption?: string;
  readonly onPress?: () => void;
  readonly onOption?: (id: string) => void;
  readonly layout?: SharedViewProps["layout"];
}

export function PlatformButton({
  kind,
  label,
  sfSymbol,
  icon,
  iconTrailing = false,
  tintColor,
  enabled = true,
  selected = false,
  options = NO_OPTIONS,
  selectedOption,
  onPress,
  onOption,
  layout,
}: PlatformButtonProps) {
  return (
    <NativeButtonHost
      kind={kind}
      label={label}
      sfSymbol={sfSymbol}
      icon={icon}
      iconTrailing={iconTrailing}
      tintColor={tintColor}
      enabled={enabled}
      selected={selected}
      options={options as ButtonOption[]}
      selectedOption={selectedOption}
      onPress={onPress}
      onOption={onOption}
      layout={layout}
    />
  );
}
