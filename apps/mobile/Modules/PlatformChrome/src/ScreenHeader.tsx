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
  HeaderActionRole,
  HeaderMenuItem,
  NativeScreenHeader as NativeScreenHeaderSpec,
} from "./specs/NativeScreenHeader.nitro";

const NativeScreenHeader = NitroModules.getHybridClass<typeof NativeScreenHeaderSpec>(
  "app.platformchrome.NativeScreenHeader",
);

export type ScreenHeaderMenuItem = HeaderMenuItem;

export interface ScreenHeaderAction {
  id: string;
  label: string;
  role?: HeaderActionRole;
  sfSymbol?: string;
  icon?: ImageLoader;
  tintColor?: ColorValue;
  enabled?: boolean;
  menu?: ScreenHeaderMenuItem[];
}

interface NativeScreenHeaderProps extends SharedViewProps {
  title: string;
  largeTitle: boolean;
  tintColor: ColorValue | undefined;
  actions: ScreenHeaderAction[];
  navigation: ScreenHeaderAction | undefined;
  searchPlaceholder: string | undefined;
  onAction: (id: string) => void;
  onSearch: ((query: string) => void) | undefined;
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
    searchPlaceholder: (view: NativeScreenHeaderSpec, placeholder: string | undefined) => {
      view.searchPlaceholder = placeholder;
    },
    onAction: (view: NativeScreenHeaderSpec, onAction: (id: string) => void) => {
      view.onAction = onAction;
    },
    onSearch: (view: NativeScreenHeaderSpec, onSearch: ((query: string) => void) | undefined) => {
      view.onSearch = onSearch;
    },
  },
);

const MATERIAL_TOP_APP_BAR_HEIGHT = 64;

const BACK: ScreenHeaderAction = { id: "back", label: "Back", role: "back" };
const CLOSE: ScreenHeaderAction = { id: "close", label: "Close", role: "close" };
const NO_ACTIONS: ScreenHeaderAction[] = [];

export interface ScreenHeaderProps {
  title: string;
  largeTitle?: boolean;
  tintColor?: ColorValue;
  actions?: ScreenHeaderAction[];
  onAction?: (id: string) => void;
  onBack?: () => void;
  onClose?: () => void;
  search?: { readonly placeholder: string; readonly onChange: (query: string) => void };
}

function navigationOf({ onBack, onClose }: Pick<ScreenHeaderProps, "onBack" | "onClose">) {
  if (onClose) return CLOSE;
  return onBack && Platform.OS === "android" ? BACK : undefined;
}

export function ScreenHeader({
  title,
  largeTitle = false,
  tintColor,
  actions = NO_ACTIONS,
  onAction,
  onBack,
  onClose,
  search,
}: ScreenHeaderProps) {
  const insets = useSafeAreaInsets();
  const host = (
    <NativeScreenHeaderHost
      title={title}
      largeTitle={largeTitle}
      tintColor={tintColor}
      actions={actions}
      navigation={navigationOf({ onBack, onClose })}
      searchPlaceholder={search?.placeholder}
      onAction={(id) => {
        if (id === BACK.id) onBack?.();
        else if (id === CLOSE.id) onClose?.();
        else onAction?.(id);
      }}
      onSearch={search?.onChange}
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
