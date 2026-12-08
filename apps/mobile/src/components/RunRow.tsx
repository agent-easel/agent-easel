import { useMemo } from "react";
import type { RunNavigationEntry } from "@agent-easel/contracts";
import { TapGestureRecognizer, Text, View } from "nitro-ui-renderer";
import { runRowAge, runRowContext, runRowStatus } from "../runs/run-row.ts";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import { RunNumber } from "./RunNumber.tsx";
import { StatusBadge } from "./StatusBadge.tsx";

const contextLine = (run: RunNavigationEntry, now: string) =>
  [run.flowName, runRowContext(run), runRowAge(run.lastActivityAt, now)]
    .filter((part): part is string => !!part)
    .join(" · ");

function RunRow({
  run,
  now,
  onPress,
}: {
  run: RunNavigationEntry;
  now: string;
  onPress?: () => void;
}) {
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer();
    gesture.onTap = () => onPress?.();
    return [gesture];
  }, [onPress]);
  const context = contextLine(run, now);
  return (
    <View
      gestureRecognizers={onPress ? tap : undefined}
      layout={{ gap: Spacing[2], padding: Spacing[4] }}
    >
      <View
        layout={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
      >
        {run.number === null ? <View /> : <RunNumber number={run.number} />}
        <StatusBadge kind={runRowStatus(run)} />
      </View>
      <Text fontSize={17} lineHeight={22} fontWeight="semibold" color={Color.foreground}>
        {run.title}
      </Text>
      {context ? (
        <Text fontSize={13} lineHeight={18} color={Color.mutedForeground} numberOfLines={2}>
          {context}
        </Text>
      ) : null}
    </View>
  );
}

function RunCard({ children }: { children: React.ReactNode }) {
  return (
    <View
      layout={{ alignSelf: "stretch", gap: Spacing[0.5] }}
      style={{ background: Color.card, cornerRadius: Radius.xl }}
    >
      {children}
    </View>
  );
}

function RowDivider() {
  return (
    <View
      layout={{ alignSelf: "stretch", height: 1, marginHorizontal: Spacing[4] }}
      style={{ background: Color.border }}
    />
  );
}

export function RunListCard({
  runs,
  now,
  openRun,
}: {
  runs: readonly RunNavigationEntry[];
  now: string;
  openRun: (run: RunNavigationEntry) => void;
}) {
  return (
    <RunCard>
      {runs.map((run, index) => (
        <View key={run.id} layout={{ alignSelf: "stretch" }}>
          {index > 0 ? <RowDivider /> : null}
          <RunRow run={run} now={now} onPress={() => openRun(run)} />
        </View>
      ))}
    </RunCard>
  );
}
