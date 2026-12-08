import { useState } from "react";
import type { RunDetail } from "@agent-easel/contracts";
import type { ProgressRow, ProgressSubflow } from "@agent-easel/domain-validation";
import { Text, View } from "nitro-ui-renderer";
import { useTap } from "../components/use-tap.ts";
import { nativeClipboard } from "../access/native-clipboard.ts";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import {
  CardHeading,
  CardLabel,
  CardText,
  DetailCard,
  GhostButton,
  LabelledRow,
  Notice,
  OpenLink,
  RowDivider,
} from "./detail-parts.tsx";
import { ImageTile } from "./ImageTile.tsx";
import { inputView, type InputViewOptions } from "./input-view.ts";
import { progressRows, type RunDetailBundle } from "./run-detail.ts";
import { resultView } from "./result-view.ts";
import { TimelineView } from "./TimelineView.tsx";

export function ProgressPanel({
  bundle,
  scope,
  empty,
  onOpenSubflow,
}: {
  bundle: RunDetailBundle | null;
  scope: readonly string[];
  empty: string;
  onOpenSubflow: (row: ProgressSubflow) => void;
}) {
  if (!bundle) {
    return (
      <Text fontSize={14} color={Color.mutedForeground}>
        Loading Run…
      </Text>
    );
  }
  let rows: readonly ProgressRow[] = [];
  let failure: string | null = null;
  try {
    rows = progressRows(bundle, scope);
  } catch (cause) {
    failure = cause instanceof Error ? cause.message : "This timeline is unavailable.";
  }
  if (failure) return <Notice text={failure} tone="problem" />;
  return <TimelineView rows={rows} empty={empty} onOpenSubflow={onOpenSubflow} />;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <GhostButton
      label={copied ? "Copied" : "Copy"}
      onPress={() => {
        void nativeClipboard.copy(text).then(() => setCopied(true));
      }}
    />
  );
}

export function ResultPanel({ run }: { run: RunDetail }) {
  const view = resultView(run);
  if (view.state !== "reached") {
    return (
      <View layout={{ alignSelf: "stretch", gap: Spacing[1] }}>
        <Text fontSize={15} lineHeight={20} fontWeight="semibold" color={Color.mutedForeground}>
          {view.title}
        </Text>
        <Text fontSize={13} lineHeight={18} color={Color.subtleForeground}>
          {view.body ?? ""}
        </Text>
      </View>
    );
  }
  return (
    <View layout={{ alignSelf: "stretch", gap: Spacing[3] }}>
      <DetailCard>
        <CardHeading
          title={view.title}
          trailing={view.copyText ? <CopyButton text={view.copyText} /> : null}
        />
        {view.flag ? (
          <View layout={{ paddingHorizontal: Spacing[4] }}>
            <Notice text={view.flag} tone="problem" />
          </View>
        ) : null}
        {view.body ? <CardText text={view.body} /> : null}
        {view.openUrl ? (
          <View layout={{ paddingHorizontal: Spacing[4], paddingBottom: Spacing[4] }}>
            <OpenLink label="Open in T3 Code ↗" url={view.openUrl} />
          </View>
        ) : null}
      </DetailCard>
      {view.artefacts.length > 0 ? (
        <DetailCard>
          {view.artefacts.map((artefact, index) => (
            <View key={`${artefact.label}-${artefact.value}`}>
              {index > 0 ? <RowDivider /> : null}
              <LabelledRow label={artefact.label} value={artefact.value} url={artefact.url} />
            </View>
          ))}
        </DetailCard>
      ) : null}
    </View>
  );
}

const DISABLED_OPACITY = 0.4;

const noop = () => undefined;

function StartAgainButton({
  enabled,
  onPress,
}: {
  readonly enabled: boolean;
  readonly onPress: () => void;
}) {
  const tap = useTap(enabled ? onPress : noop);
  return (
    <View
      gestureRecognizers={tap}
      layout={{
        alignSelf: "stretch",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: Spacing[2],
        height: 48,
        borderWidth: 1,
      }}
      style={{
        background: Color.accent,
        borderColor: Color.border,
        cornerRadius: Radius.pill,
        opacity: enabled ? 1 : DISABLED_OPACITY,
      }}
    >
      <Text fontSize={15} lineHeight={20} fontWeight="semibold" color={Color.foreground}>
        ↺ Start again with this input
      </Text>
    </View>
  );
}

export function InputPanel({
  run,
  options,
  onStartAgain,
  canStartAgain,
}: {
  run: RunDetail;
  options: InputViewOptions;
  onStartAgain: () => void;
  canStartAgain: boolean;
}) {
  const view = inputView(run, options);
  return (
    <View layout={{ alignSelf: "stretch", gap: Spacing[3] }}>
      <DetailCard>
        <View
          layout={{
            flexDirection: "row",
            alignItems: "center",
            gap: Spacing[2],
            paddingTop: Spacing[2],
          }}
        >
          <View layout={{ flex: 1 }}>
            <CardLabel text="Prompt" />
          </View>
          <View layout={{ paddingRight: Spacing[4] }}>
            <CopyButton text={view.prompt} />
          </View>
        </View>
        <CardText text={view.prompt} />
        {view.images.length > 0 ? (
          <View
            layout={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: Spacing[2],
              paddingHorizontal: Spacing[4],
            }}
          >
            {view.images.map((image) => (
              <ImageTile key={image.label} sha256={image.sha256} size={96} />
            ))}
          </View>
        ) : null}
      </DetailCard>
      <DetailCard>
        {view.rows.map((row, index) => (
          <View key={row.label}>
            {index > 0 ? <RowDivider /> : null}
            <LabelledRow label={row.label} value={row.value} accent={row.accent} url={null} />
          </View>
        ))}
        {view.originUrl ? (
          <View layout={{ paddingHorizontal: Spacing[4], paddingBottom: Spacing[4] }}>
            <OpenLink label="Open the issue ↗" url={view.originUrl} />
          </View>
        ) : null}
      </DetailCard>
      <StartAgainButton enabled={canStartAgain} onPress={onStartAgain} />
    </View>
  );
}
