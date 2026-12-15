import { Image, Text, View } from "nitro-ui-renderer";
import finished from "../assets/icons/status-finished.svg";
import needsInput from "../assets/icons/status-needs-input.svg";
import problem from "../assets/icons/status-problem.svg";
import stopped from "../assets/icons/status-stopped.svg";
import waiting from "../assets/icons/status-waiting.svg";
import working from "../assets/icons/status-working.svg";
import { phone } from "../theme/scale.ts";
import { Radius, runState, type RunStateKind } from "../theme/tokens.ts";

const icons = {
  working,
  waiting,
  "needs-input": needsInput,
  problem,
  finished,
  stopped,
} satisfies Record<RunStateKind, unknown>;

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
      <Image
        image={icons[kind]}
        layout={{ width: phone(12), height: phone(12) }}
        style={{ tintColor: color }}
      />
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
