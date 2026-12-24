import { Text, View } from "nitro-ui-renderer";
import { phone } from "../theme/scale.ts";
import { Radius, runState, type RunStateKind } from "../theme/tokens.ts";
import { StatusIcon } from "./StatusIcon.tsx";

export function StatusBadge({ kind }: { kind: RunStateKind }) {
  const { label, color, tint } = runState(kind);
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: phone(4),
        paddingLeft: phone(5),
        paddingRight: phone(6),
        paddingVertical: phone(2),
      }}
      style={{ background: tint, cornerRadius: phone(Radius.sm) }}
    >
      <StatusIcon kind={kind} size={phone(12)} />
      <Text
        fontSize={phone(11)}
        lineHeight={phone(14)}
        fontWeight="medium"
        color={color}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}
