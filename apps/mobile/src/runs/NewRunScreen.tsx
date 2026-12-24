import { useMemo } from "react";
import { PlatformButton, ScreenHeader, type ScreenHeaderAction } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import { ScrollView, ScrollViewContent, Text, TextInput, View } from "nitro-ui-renderer";
import { SmallButton } from "../components/Button.tsx";
import { ControlIcon } from "../components/icons.ts";
import { SectionHeading } from "../components/SectionHeading.tsx";
import type { RunStack } from "../screens/run-routes.ts";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import { ImageTile } from "./ImageTile.tsx";
import type { StartChoice, StartDraft } from "./start-draft.ts";
import { useStartSheet, type StartSheet } from "./use-start-sheet.ts";

const TILE = 96;

const START = "start";

const startActions = (enabled: boolean): ScreenHeaderAction[] => [
  { id: START, label: "Start Run", role: "confirm", tintColor: Color.primary, enabled },
];

const CHIP_ROW_GAP = Platform.OS === "ios" ? Spacing[2] : 0;

const PAINTED_SHEET = Platform.OS === "ios" ? { background: Color.card } : {};

const OUTLINED_ON_SHEET = { borderColor: Color.secondaryOutline, cornerRadius: Radius.card };

export interface NewRunParams {
  readonly draft?: StartDraft;
  readonly again?: boolean;
}

const paramsOf = (params: unknown): NewRunParams => (params as NewRunParams | undefined) ?? {};

function FlowChips({
  flows,
  flowId,
  onChoose,
}: {
  flows: readonly StartChoice[];
  flowId: string;
  onChoose: (id: string) => void;
}) {
  if (flows.length === 0) {
    return (
      <Text fontSize={15} lineHeight={20} color={Color.mutedForeground}>
        No ready Flow can start in this Project.
      </Text>
    );
  }
  return (
    <View
      layout={{
        flexDirection: "row",
        flexWrap: "wrap",
        columnGap: Spacing[2],
        rowGap: CHIP_ROW_GAP,
      }}
    >
      {flows.map((flow) => (
        <PlatformButton
          key={flow.id}
          kind="chip"
          label={flow.name}
          selected={flow.id === flowId}
          onPress={() => onChoose(flow.id)}
        />
      ))}
    </View>
  );
}

function ProjectRow({
  name,
  projects,
  projectId,
  onChoose,
}: {
  name: string;
  projects: readonly StartChoice[];
  projectId: string;
  onChoose: (id: string) => void;
}) {
  const options = useMemo(() => projects.map(({ id, name: label }) => ({ id, label })), [projects]);
  return (
    <View
      layout={{
        alignSelf: "stretch",
        flexDirection: "row",
        alignItems: "center",
        gap: Spacing[3],
        paddingHorizontal: Spacing[4],
        borderWidth: 1,
      }}
      style={OUTLINED_ON_SHEET}
    >
      <Text layout={{ flex: 1 }} fontSize={16} lineHeight={21} color={Color.mutedForeground}>
        Project
      </Text>
      <PlatformButton
        kind="menu"
        label={name}
        options={options}
        selectedOption={projectId}
        tintColor={Color.foreground}
        onOption={onChoose}
        layout={{ flexShrink: 1 }}
      />
    </View>
  );
}

function Problem({ text }: { readonly text: string }) {
  return (
    <Text fontSize={14} lineHeight={19} color={Color.attention}>
      {text}
    </Text>
  );
}

function SheetBody({ sheet, again }: { sheet: StartSheet; again: boolean }) {
  return (
    <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="always">
      <ScrollViewContent layout={{ alignSelf: "stretch", gap: Spacing[4], padding: Spacing[4] }}>
        <View layout={{ gap: CHIP_ROW_GAP }}>
          <SectionHeading label="Flow" />
          <FlowChips flows={sheet.flows} flowId={sheet.flowId} onChoose={sheet.chooseFlow} />
        </View>
        <ProjectRow
          name={sheet.projectName}
          projects={sheet.projects}
          projectId={sheet.projectId}
          onChoose={sheet.chooseProject}
        />
        <TextInput
          defaultValue={sheet.prompt}
          multiline
          placeholder="Describe what the Run should do…"
          onTextChanged={(change) => sheet.changePrompt(change.text)}
          layout={{ height: 200, padding: Spacing[4], borderWidth: 1 }}
          style={OUTLINED_ON_SHEET}
        />
        {sheet.images.length > 0 ? (
          <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: Spacing[2] }}>
            {sheet.images.map((image) => (
              <ImageTile key={image.imageId} sha256={image.sha256} size={TILE} />
            ))}
          </View>
        ) : null}
        <View layout={{ alignItems: "center" }}>
          <SmallButton
            label={
              sheet.images.length === 0 ? "Add image" : `Add image (${String(sheet.images.length)})`
            }
            icon={ControlIcon.addImage}
            onPress={sheet.attach}
          />
        </View>
        {sheet.unreachable ? (
          <Problem text="Server unreachable. You can start a Run once it is back." />
        ) : null}
        {sheet.problem === null ? null : <Problem text={sheet.problem} />}
        {again ? (
          <Text fontSize={13} lineHeight={18} color={Color.mutedForeground}>
            Starting again sends this Run's own prompt and image bytes again.
          </Text>
        ) : null}
      </ScrollViewContent>
    </ScrollView>
  );
}

export function NewRunScreen() {
  const navigation = useNavigation<RunStack>();
  const { draft, again } = paramsOf(useRoute().params);
  const sheet = useStartSheet(draft, again === true);
  const actions = useMemo(() => startActions(sheet.canStart), [sheet.canStart]);

  const start = () => {
    void sheet.start().then((run) => {
      if (run === null) return;
      navigation.pop();
      navigation.navigate("RunDetail", { runId: run.id });
    });
  };

  return (
    <View layout={{ flex: 1 }} style={PAINTED_SHEET}>
      <ScreenHeader
        title={again === true ? "New Run again" : "New Run"}
        tintColor={Color.foreground}
        onClose={() => navigation.pop()}
        actions={actions}
        onAction={(id) => {
          if (id === START) start();
        }}
      />
      <SheetBody sheet={sheet} again={again === true} />
    </View>
  );
}
