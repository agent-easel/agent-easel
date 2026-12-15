import { NitroModules } from "nitro-core";
import { View, registerView, viewPropsSetters, type SharedViewProps } from "nitro-ui-renderer";
import type { NativeDashedBorder as NativeDashedBorderSpec } from "./specs/NativeDashedBorder.nitro";

const NativeDashedBorder = NitroModules.getHybridClass<typeof NativeDashedBorderSpec>(
  "app.platformchrome.NativeDashedBorder",
);

interface NativeDashedBorderProps extends SharedViewProps {
  color: number;
  strokeWidth: number;
  strokeRadius: number;
  dashLength: number;
  gapLength: number;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    PlatformChromeDashedBorder: {
      view: NativeDashedBorderSpec;
      props: NativeDashedBorderProps;
    };
  }
}

const NativeDashedBorderHost = registerView(
  "PlatformChromeDashedBorder",
  () => new NativeDashedBorder(),
  {
    ...viewPropsSetters,
    color: (view: NativeDashedBorderSpec, color: number) => {
      view.color = color;
    },
    strokeWidth: (view: NativeDashedBorderSpec, strokeWidth: number) => {
      view.strokeWidth = strokeWidth;
    },
    strokeRadius: (view: NativeDashedBorderSpec, strokeRadius: number) => {
      view.strokeRadius = strokeRadius;
    },
    dashLength: (view: NativeDashedBorderSpec, dashLength: number) => {
      view.dashLength = dashLength;
    },
    gapLength: (view: NativeDashedBorderSpec, gapLength: number) => {
      view.gapLength = gapLength;
    },
  },
);

export interface DashedBorderProps {
  readonly color: number;
  readonly strokeWidth?: number;
  readonly cornerRadius?: number;
  readonly dashLength?: number;
  readonly gapLength?: number;
}

export function DashedBorder({
  color,
  strokeWidth = 1,
  cornerRadius = 8,
  dashLength = 6,
  gapLength = 4,
}: DashedBorderProps) {
  return (
    <View
      layout={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
      isUserInteractionEnabled={false}
    >
      <NativeDashedBorderHost
        color={color}
        strokeWidth={strokeWidth}
        strokeRadius={cornerRadius}
        dashLength={dashLength}
        gapLength={gapLength}
        layout={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
      />
    </View>
  );
}
