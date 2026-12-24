import type { ReactNode } from "react";
import { View } from "nitro-ui-renderer";
import { Color, Radius, Spacing } from "../theme/tokens.ts";

export function Card({
  borderColor = Color.border,
  children,
}: {
  readonly borderColor?: number;
  readonly children: ReactNode;
}) {
  return (
    <View
      layout={{ alignSelf: "stretch", borderWidth: 1, overflow: "hidden" }}
      style={{ background: Color.card, borderColor, cornerRadius: Radius.card }}
    >
      {children}
    </View>
  );
}

function Separator() {
  return (
    <View
      layout={{ height: 1, marginHorizontal: Spacing[4] }}
      style={{ background: Color.border }}
    />
  );
}

export function CardRows<Item>({
  items,
  keyOf,
  render,
}: {
  readonly items: readonly Item[];
  readonly keyOf: (item: Item) => string;
  readonly render: (item: Item) => ReactNode;
}) {
  return (
    <Card>
      {items.map((item, index) => (
        <View key={keyOf(item)} layout={{ alignSelf: "stretch" }}>
          {index > 0 ? <Separator /> : null}
          {render(item)}
        </View>
      ))}
    </Card>
  );
}
