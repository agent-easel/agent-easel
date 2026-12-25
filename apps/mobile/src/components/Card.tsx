import { useMemo, type ReactNode } from "react";
import { View } from "nitro-ui-renderer";
import { Color, Radius, Spacing } from "../theme/tokens.ts";

const CARD = { alignSelf: "stretch", borderWidth: 1, overflow: "hidden" } as const;
const SEPARATOR = { height: 1, marginHorizontal: Spacing[4] } as const;
const SEPARATOR_STYLE = { background: Color.border };
const STRETCHED = { alignSelf: "stretch" } as const;

export function Card({
  borderColor = Color.border,
  children,
}: {
  readonly borderColor?: number;
  readonly children: ReactNode;
}) {
  const style = useMemo(
    () => ({ background: Color.card, borderColor, cornerRadius: Radius.card }),
    [borderColor],
  );
  return (
    <View layout={CARD} style={style}>
      {children}
    </View>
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
        <View key={keyOf(item)} layout={STRETCHED}>
          {index > 0 ? <View layout={SEPARATOR} style={SEPARATOR_STYLE} /> : null}
          {render(item)}
        </View>
      ))}
    </Card>
  );
}
