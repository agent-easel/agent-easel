import { useMemo } from "react";
import { Platform } from "nitro-ui-core";
import { isLiquidGlassSupported, LiquidGlassView } from "nitro-ui-glass";
import {
  Image,
  TapGestureRecognizer,
  Text,
  View,
  type ColorValue,
  type ImageProps,
} from "nitro-ui-renderer";
import { Color, Spacing } from "../theme/tokens.ts";

const HEIGHT = 52;
const LIQUID_GLASS_CAPSULE_RADIUS = HEIGHT / 2;

type ButtonProps = {
  label: string;
  icon?: ImageProps["image"];
  iconSize?: number;
  variant: "primary" | "secondary";
  onPress?: () => void;
};

export function Button({ label, icon, iconSize = 18, variant, onPress }: ButtonProps) {
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer();
    gesture.onTap = () => onPress?.();
    return [gesture];
  }, [onPress]);
  const primary = variant === "primary";
  const ios = Platform.OS === "ios";
  const fill = primary ? Color.primary : ios ? Color.secondaryFill : undefined;
  const background = ios && isLiquidGlassSupported ? undefined : fill;
  const foreground = primary ? Color.primaryForeground : Color.foreground;
  return (
    <LiquidGlassView
      interactive
      effect={ios ? "regular" : "none"}
      tintColor={primary && ios ? Color.primary : undefined}
      colorScheme="dark"
      gestureRecognizers={tap}
      layout={{
        alignSelf: "stretch",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: Spacing[2],
        height: HEIGHT,
        borderWidth: primary ? 0 : 1,
      }}
      style={{
        cornerRadius: ios ? LIQUID_GLASS_CAPSULE_RADIUS : Spacing[5],
        borderColor: ios ? Color.secondaryOutline : Color.border,
        background,
      }}
    >
      {icon ? <ButtonIcon icon={icon} size={iconSize} tint={foreground} /> : null}
      <Text fontSize={17} fontWeight="semibold" color={foreground} numberOfLines={1}>
        {label}
      </Text>
    </LiquidGlassView>
  );
}

function ButtonIcon({
  icon,
  size,
  tint,
}: {
  icon: ImageProps["image"];
  size: number;
  tint: ColorValue;
}) {
  return (
    <View layout={{ width: 18, height: 18 }}>
      <Image image={icon} layout={{ width: size, height: size }} style={{ tintColor: tint }} />
    </View>
  );
}
