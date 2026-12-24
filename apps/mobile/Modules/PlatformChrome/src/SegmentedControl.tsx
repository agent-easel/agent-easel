import { NitroModules } from "nitro-core";
import { Platform } from "nitro-ui-core";
import { View, registerView, viewPropsSetters, type SharedViewProps } from "nitro-ui-renderer";
import type {
  NativeSegmentedControl as NativeSegmentedControlSpec,
  SegmentOption,
} from "./specs/NativeSegmentedControl.nitro";

export type { SegmentOption };

const NativeSegmentedControl = NitroModules.getHybridClass<typeof NativeSegmentedControlSpec>(
  "app.platformchrome.NativeSegmentedControl",
);

interface NativeSegmentedControlProps extends SharedViewProps {
  segments: SegmentOption[];
  selectedId: string;
  onSelect: ((id: string) => void) | undefined;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    PlatformChromeSegmentedControl: {
      view: NativeSegmentedControlSpec;
      props: NativeSegmentedControlProps;
    };
  }
}

const NativeSegmentedControlHost = registerView(
  "PlatformChromeSegmentedControl",
  () => new NativeSegmentedControl(),
  {
    ...viewPropsSetters,
    segments: (view: NativeSegmentedControlSpec, segments: SegmentOption[]) => {
      view.segments = segments;
    },
    selectedId: (view: NativeSegmentedControlSpec, selectedId: string) => {
      view.selectedId = selectedId;
    },
    onSelect: (view: NativeSegmentedControlSpec, onSelect: ((id: string) => void) | undefined) => {
      view.onSelect = onSelect;
    },
  },
);

export interface SegmentedControlProps {
  segments: readonly SegmentOption[];
  selectedId: string;
  onSelect?: (id: string) => void;
}

const HEIGHT = Platform.OS === "ios" ? 36 : 40;

export function SegmentedControl({ segments, selectedId, onSelect }: SegmentedControlProps) {
  return (
    <View layout={{ alignSelf: "stretch" }}>
      <NativeSegmentedControlHost
        segments={segments as SegmentOption[]}
        selectedId={selectedId}
        onSelect={onSelect}
        layout={{ alignSelf: "stretch", height: HEIGHT }}
      />
    </View>
  );
}
