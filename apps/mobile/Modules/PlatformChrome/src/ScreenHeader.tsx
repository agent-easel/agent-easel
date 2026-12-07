import { NitroModules } from "nitro-core";
import { Platform } from "nitro-ui-core";
import {
  View,
  processColor,
  registerView,
  useSafeAreaInsets,
  viewPropsSetters,
  type ColorValue,
  type SharedViewProps,
} from "nitro-ui-renderer";
import type { ImageLoader } from "nitro-ui-renderer/hybrids";
import type {
  HeaderAction as NativeHeaderAction,
  NativeScreenHeader as NativeScreenHeaderSpec,
} from "./specs/NativeScreenHeader.nitro";

const NativeScreenHeader = NitroModules.getHybridClass<typeof NativeScreenHeaderSpec>(
  "app.platformchrome.NativeScreenHeader",
);

export interface ScreenHeaderAction {
  id: string;
  label: string;
  sfSymbol?: string;
  icon?: ImageLoader;
  tintColor?: ColorValue;
  enabled?: boolean;
}

interface NativeScreenHeaderProps extends SharedViewProps {
  title: string;
  largeTitle: boolean;
  tintColor: ColorValue | undefined;
  actions: ScreenHeaderAction[];
  navigation: ScreenHeaderAction | undefined;
  onAction: ((id: string) => void) | undefined;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    PlatformChromeScreenHeader: { view: NativeScreenHeaderSpec; props: NativeScreenHeaderProps };
  }
}

function nativeAction({ tintColor, ...action }: ScreenHeaderAction): NativeHeaderAction {
  return tintColor === undefined ? action : { ...action, tintColor: processColor(tintColor) };
}

const NativeScreenHeaderHost = registerView(
  "PlatformChromeScreenHeader",
  () => new NativeScreenHeader(),
  {
    ...viewPropsSetters,
    title: (view: NativeScreenHeaderSpec, title: string) => {
      view.title = title;
    },
    largeTitle: (view: NativeScreenHeaderSpec, largeTitle: boolean) => {
      view.largeTitle = largeTitle;
    },
    tintColor: (view: NativeScreenHeaderSpec, color: ColorValue | undefined) => {
      view.tintColor = color === undefined ? undefined : processColor(color);
    },
    actions: (view: NativeScreenHeaderSpec, actions: ScreenHeaderAction[]) => {
      view.actions = actions.map(nativeAction);
    },
    navigation: (view: NativeScreenHeaderSpec, navigation: ScreenHeaderAction | undefined) => {
      view.navigation = navigation === undefined ? undefined : nativeAction(navigation);
    },
    onAction: (view: NativeScreenHeaderSpec, onAction: ((id: string) => void) | undefined) => {
      view.onAction = onAction;
    },
  },
);

const MATERIAL_TOP_APP_BAR_HEIGHT = 64;

export interface ScreenHeaderProps {
  title: string;
  largeTitle?: boolean;
  tintColor?: ColorValue;
  actions?: ScreenHeaderAction[];
  navigation?: ScreenHeaderAction;
  onAction?: (id: string) => void;
}

export function ScreenHeader({
  title,
  largeTitle = false,
  tintColor,
  actions = [],
  navigation,
  onAction,
}: ScreenHeaderProps) {
  const insets = useSafeAreaInsets();
  const host = (
    <NativeScreenHeaderHost
      title={title}
      largeTitle={largeTitle}
      tintColor={tintColor}
      actions={actions}
      navigation={navigation}
      onAction={onAction}
      layout={
        Platform.OS === "android"
          ? { height: MATERIAL_TOP_APP_BAR_HEIGHT }
          : { position: "absolute", width: 0, height: 0 }
      }
    />
  );
  if (Platform.OS !== "android") return host;
  return <View layout={{ paddingTop: insets.top }}>{host}</View>;
}
