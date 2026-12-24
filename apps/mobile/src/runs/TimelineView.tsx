import { DashedBorder, Pressable } from "app-platformchrome";
import type { ReactNode } from "react";
import type {
  ProgressJoin,
  ProgressRow,
  ProgressSubflow,
  ProgressVisit,
} from "@agent-easel/domain-validation";
import { Text, View } from "nitro-ui-renderer";
import { Chevron } from "../components/Row.tsx";
import { SectionHeading } from "../components/SectionHeading.tsx";
import { StatusIcon } from "../components/StatusIcon.tsx";
import { Color, Radius, Spacing, runState, type RunStateKind } from "../theme/tokens.ts";
import { parallelLabel, progressRowView } from "./progress-view.ts";
import { clockTime } from "./time-labels.ts";

const NODE = 28;
const TITLE_LINE = 22;

const ROW_CONTENT = {
  gap: Spacing[1.5],
  paddingTop: (NODE - TITLE_LINE) / 2,
  paddingBottom: Spacing[1],
} as const;

const PRESSED_AREA = {
  marginHorizontal: -Spacing[2],
  paddingHorizontal: Spacing[2],
  overflow: "hidden",
} as const;

type OpenSubflow = (row: ProgressSubflow) => void;

function Node({ kind }: { kind: RunStateKind }) {
  const { color, tint } = runState(kind);
  return (
    <View
      layout={{
        width: NODE,
        height: NODE,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 2,
      }}
      style={{ background: tint, borderColor: color, cornerRadius: NODE / 2 }}
    >
      <StatusIcon kind={kind} size={14} />
    </View>
  );
}

function Connector({ color }: { color: number }) {
  return <View layout={{ width: 2, flexGrow: 1 }} style={{ background: color }} />;
}

function ExitChip({ name }: { name: string }) {
  return (
    <View
      layout={{
        alignSelf: "flex-start",
        paddingHorizontal: Spacing[2],
        paddingVertical: Spacing[0.5],
      }}
      style={{ background: Color.border, cornerRadius: Radius.pill }}
    >
      <Text fontSize={13} lineHeight={18} fontWeight="medium" color={Color.mutedForeground}>
        {`→ ${name}`}
      </Text>
    </View>
  );
}

function VisitChip({ text }: { text: string }) {
  return (
    <View
      layout={{ paddingHorizontal: Spacing[1.5], paddingVertical: 1, borderWidth: 1 }}
      style={{ borderColor: Color.border, cornerRadius: Radius.sm }}
    >
      <Text
        fontSize={12}
        lineHeight={16}
        fontWeight="medium"
        color={Color.statusWaiting}
        numberOfLines={1}
      >
        {text}
      </Text>
    </View>
  );
}

function Time({ at }: { at: string }) {
  return (
    <Text fontSize={13} lineHeight={18} color={Color.subtleForeground} numberOfLines={1}>
      {clockTime(at)}
    </Text>
  );
}

type BlockRow = ProgressVisit | ProgressJoin | ProgressSubflow;

function RowContent({ row }: { row: BlockRow }) {
  const view = progressRowView(row);
  return (
    <>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: Spacing[2] }}>
        <View layout={{ flex: 1, flexDirection: "row", alignItems: "center", gap: Spacing[2] }}>
          <Text
            layout={{ flexShrink: 1 }}
            fontSize={17}
            lineHeight={TITLE_LINE}
            fontWeight="semibold"
            color={Color.foreground}
          >
            {view.title}
          </Text>
          {view.visits ? <VisitChip text={view.visits} /> : null}
        </View>
        <Time at={view.at} />
        {view.opens ? <Chevron /> : null}
      </View>
      {view.progress ? (
        <Text fontSize={14} lineHeight={19} color={Color.statusWaiting}>
          {view.progress}
        </Text>
      ) : null}
      {view.exit ? <ExitChip name={view.exit} /> : null}
    </>
  );
}

function TimelineRow({
  row,
  last,
  onOpenSubflow,
}: {
  row: BlockRow;
  last: boolean;
  onOpenSubflow: OpenSubflow;
}) {
  const { state } = progressRowView(row);
  return (
    <View layout={{ flexDirection: "row", gap: Spacing[3] }}>
      <View layout={{ width: NODE, alignItems: "center" }}>
        <Node kind={state} />
        {last ? null : <Connector color={runState(state).color} />}
      </View>
      <View layout={{ flex: 1, paddingBottom: last ? 0 : Spacing[4] }}>
        {row.kind === "subflow" ? (
          <Pressable
            onPress={() => onOpenSubflow(row)}
            layout={{ ...ROW_CONTENT, ...PRESSED_AREA }}
            style={{ cornerRadius: Radius.lg }}
          >
            <RowContent row={row} />
          </Pressable>
        ) : (
          <View layout={ROW_CONTENT}>
            <RowContent row={row} />
          </View>
        )}
      </View>
    </View>
  );
}

function ParallelGroup({
  at,
  branches,
  lineColor,
  last,
  onOpenSubflow,
}: {
  at: string;
  branches: readonly (readonly ProgressRow[])[];
  lineColor: number;
  last: boolean;
  onOpenSubflow: OpenSubflow;
}) {
  return (
    <View layout={{ flexDirection: "row", gap: Spacing[3] }}>
      <View layout={{ width: NODE, alignItems: "center" }}>
        <Connector color={lineColor} />
      </View>
      <View layout={{ flex: 1, paddingBottom: last ? 0 : Spacing[5] }}>
        <View layout={{ gap: Spacing[3], padding: Spacing[3] }}>
          <View layout={{ flexDirection: "row", alignItems: "center", gap: Spacing[2] }}>
            <View layout={{ flex: 1 }}>
              <SectionHeading label={parallelLabel(branches.length)} />
            </View>
            <Time at={at} />
          </View>
          {branches.map((lane, laneIndex) => (
            <Lane key={`lane-${String(laneIndex)}`} label={`Lane ${String(laneIndex + 1)}`}>
              <TimelineView rows={lane} onOpenSubflow={onOpenSubflow} />
            </Lane>
          ))}
          <DashedBorder color={Color.border} cornerRadius={Radius.xl} />
        </View>
      </View>
    </View>
  );
}

function Lane({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View layout={{ gap: Spacing[2] }}>
      <Text fontSize={13} lineHeight={18} color={Color.subtleForeground}>
        {label}
      </Text>
      {children}
    </View>
  );
}

const lineAfter = (row: ProgressRow | undefined) =>
  row === undefined || row.kind === "parallel"
    ? Color.border
    : runState(progressRowView(row).state).color;

export function TimelineView({
  rows,
  onOpenSubflow,
}: {
  rows: readonly ProgressRow[];
  onOpenSubflow: OpenSubflow;
}) {
  return (
    <View layout={{ alignSelf: "stretch" }}>
      {rows.map((row, index) =>
        row.kind === "parallel" ? (
          <ParallelGroup
            key={row.key}
            at={row.at}
            branches={row.branches}
            lineColor={lineAfter(rows[index - 1])}
            last={index === rows.length - 1}
            onOpenSubflow={onOpenSubflow}
          />
        ) : (
          <TimelineRow
            key={row.key}
            row={row}
            last={index === rows.length - 1}
            onOpenSubflow={onOpenSubflow}
          />
        ),
      )}
    </View>
  );
}
