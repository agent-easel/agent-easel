import { useMemo } from "react";
import { TapGestureRecognizer, Text } from "nitro-ui-renderer";
import { Color } from "../theme/tokens.ts";

type TextLinkProps = {
  label: string;
  onPress: () => void;
};

export function TextLink({ label, onPress }: TextLinkProps) {
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer();
    gesture.onTap = onPress;
    return [gesture];
  }, [onPress]);
  return (
    <Text
      fontSize={16}
      fontWeight="semibold"
      textAlign="center"
      color={Color.statusWaiting}
      gestureRecognizers={tap}
      layout={{ alignSelf: "center", paddingVertical: 10, paddingHorizontal: 12 }}
    >
      {label}
    </Text>
  );
}
