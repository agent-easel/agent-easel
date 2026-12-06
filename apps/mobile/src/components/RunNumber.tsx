import { RUN_NUMBER_PREFIX } from "@agent-easel/contracts";
import { Text, View } from "nitro-ui-renderer";
import { phone } from "../theme/scale.ts";
import { Color, Radius } from "../theme/tokens.ts";

export function RunNumber({ number }: { number: number }) {
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        borderWidth: phone(1),
        paddingHorizontal: phone(3),
        paddingVertical: phone(1),
      }}
      style={{
        background: Color.accent,
        borderColor: Color.border,
        cornerRadius: phone(Radius.sm),
      }}
    >
      <Text
        fontSize={phone(10)}
        lineHeight={phone(12)}
        fontWeight="medium"
        color={Color.mutedForeground}
      >
        {RUN_NUMBER_PREFIX}
      </Text>
      <Text
        fontSize={phone(10)}
        lineHeight={phone(12)}
        fontWeight="semibold"
        color={Color.foreground}
      >
        {String(number)}
      </Text>
    </View>
  );
}
