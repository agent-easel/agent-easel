import type { RunDetail } from "@agent-easel/contracts";
import type { ProgressRow, ProgressSubflow } from "@agent-easel/domain-validation";
import { Text, View } from "nitro-ui-renderer";
import { Button } from "../components/Button.tsx";
import { Card, CardRows } from "../components/Card.tsx";
import { ControlIcon } from "../components/icons.ts";
import { ValueRow } from "../components/Row.tsx";
import { SectionHeading } from "../components/SectionHeading.tsx";
import { StatusIcon } from "../components/StatusIcon.tsx";
import { Color, Spacing } from "../theme/tokens.ts";
import {
  CardBody,
  CardHeading,
  CardText,
  Notice,
  OpenLink,
  openExternally,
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
  bundle: RunDetailBundle;
  scope: readonly string[];
  empty: string;
  onOpenSubflow: (row: ProgressSubflow) => void;
}) {
  let rows: readonly ProgressRow[] = [];
  let failure: string | null = null;
  try {
    rows = progressRows(bundle, scope);
  } catch (cause) {
    failure = cause instanceof Error ? cause.message : "This timeline is unavailable.";
  }
  if (failure) return <Notice text={failure} tone="problem" />;
  if (rows.length === 0) return <Notice text={empty} />;
  return <TimelineView rows={rows} onOpenSubflow={onOpenSubflow} />;
}

function LinkedValueRow({
  label,
  value,
  url,
}: {
  readonly label: string;
  readonly value: string;
  readonly url: string | null;
}) {
  if (url === null) return <ValueRow label={label} value={value} />;
  return (
    <ValueRow
      label={label}
      value={value}
      valueColor={Color.statusWaiting}
      onPress={() => openExternally(url)}
    />
  );
}

export function ResultPanel({ run }: { run: RunDetail }) {
  const view = resultView(run);
  if (view.state !== "reached") {
    return (
      <View layout={{ alignSelf: "stretch", gap: Spacing[1] }}>
        <Text fontSize={17} lineHeight={22} fontWeight="semibold" color={Color.foreground}>
          {view.title}
        </Text>
        {view.body ? <Notice text={view.body} /> : null}
      </View>
    );
  }
  return (
    <View layout={{ alignSelf: "stretch", gap: Spacing[4] }}>
      <Card>
        <CardHeading copyText={view.copyText}>
          <StatusIcon kind={view.flag ? "problem" : "finished"} size={18} />
          <Text
            layout={{ flex: 1 }}
            fontSize={17}
            lineHeight={22}
            fontWeight="semibold"
            color={Color.foreground}
          >
            {view.title}
          </Text>
        </CardHeading>
        <CardBody>
          {view.flag ? <Notice text={view.flag} tone="problem" /> : null}
          {view.body ? <CardText text={view.body} color={Color.mutedForeground} /> : null}
          {view.openUrl ? <OpenLink label="Open in T3 Code" url={view.openUrl} /> : null}
        </CardBody>
      </Card>
      {view.artefacts.length > 0 ? (
        <CardRows
          items={view.artefacts}
          keyOf={(artefact) => `${artefact.label}-${artefact.value}`}
          render={(artefact) => <LinkedValueRow {...artefact} />}
        />
      ) : null}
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
    <View layout={{ alignSelf: "stretch", gap: Spacing[4] }}>
      <Card>
        <CardHeading copyText={view.prompt}>
          <SectionHeading label="Prompt" />
        </CardHeading>
        <CardBody>
          <CardText text={view.prompt} />
          {view.images.length > 0 ? (
            <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: Spacing[2] }}>
              {view.images.map((image) => (
                <ImageTile key={image.label} sha256={image.sha256} size={96} />
              ))}
            </View>
          ) : null}
        </CardBody>
      </Card>
      <CardRows
        items={view.rows}
        keyOf={(row) => row.label}
        render={(row) => <LinkedValueRow {...row} />}
      />
      <Button
        variant="secondary"
        label="Start again with this input"
        icon={ControlIcon.startAgain}
        enabled={canStartAgain}
        onPress={onStartAgain}
      />
    </View>
  );
}
