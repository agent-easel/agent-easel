import { useNavigation, useRoute } from "nitro-ui-navigation";
import { Image, ScrollView, ScrollViewContent, Text, TextInput, View } from "nitro-ui-renderer";
import addImage from "../assets/icons/add-image.svg";
import { useTap } from "../components/use-tap.ts";
import { Color, Radius, Spacing } from "../theme/tokens.ts";
import { ImageTile } from "./ImageTile.tsx";
import { useStartSheet, type StartSheet } from "./use-start-sheet.ts";
import type { StartChoice, StartDraft } from "./start-draft.ts";
import type { RunStack } from "../screens/run-routes.ts";

const TILE = 96;

export interface NewRunParams {
  readonly draft?: StartDraft;
  readonly again?: boolean;
}

const paramsOf = (params: unknown): NewRunParams => (params as NewRunParams | undefined) ?? {};

const DISABLED_OPACITY = 0.4;

const noop = () => undefined;

function HeaderButton({
  glyph,
  filled,
  enabled = true,
  onPress,
}: {
  glyph: string;
  filled: boolean;
  enabled?: boolean;
  onPress: () => void;
}) {
  const tap = useTap(enabled ? onPress : noop);
  return (
    <View
      gestureRecognizers={tap}
      layout={{
        width: 36,
        height: 36,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: filled ? 0 : 1,
      }}
      style={{
        background: filled ? Color.primary : Color.accent,
        borderColor: filled ? undefined : Color.border,
        cornerRadius: 18,
        opacity: enabled ? 1 : DISABLED_OPACITY,
      }}
    >
      <Text
        fontSize={15}
        lineHeight={18}
        color={filled ? Color.primaryForeground : Color.mutedForeground}
      >
        {glyph}
      </Text>
    </View>
  );
}

function FlowChip({
  name,
  selected,
  onPress,
}: StartChoice & { selected: boolean; onPress: () => void }) {
  const tap = useTap(onPress);
  return (
    <View
      gestureRecognizers={tap}
      layout={{
        paddingHorizontal: Spacing[3],
        paddingVertical: Spacing[2],
        borderWidth: selected ? 0 : 1,
      }}
      style={{
        background: selected ? Color.primary : Color.accent,
        borderColor: selected ? undefined : Color.border,
        cornerRadius: Radius.pill,
      }}
    >
      <Text
        fontSize={13}
        lineHeight={18}
        fontWeight="medium"
        color={selected ? Color.primaryForeground : Color.mutedForeground}
        numberOfLines={1}
      >
        {name}
      </Text>
    </View>
  );
}

function FlowChips({
  flows,
  flowId,
  onChoose,
}: {
  flows: readonly StartChoice[];
  flowId: string;
  onChoose: (id: string) => void;
}) {
  return (
    <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: Spacing[2] }}>
      {flows.length === 0 ? (
        <Text fontSize={13} lineHeight={18} color={Color.subtleForeground}>
          No ready Flow can start in this Project.
        </Text>
      ) : null}
      {flows.map((flow) => (
        <FlowChip
          key={flow.id}
          id={flow.id}
          name={flow.name}
          selected={flow.id === flowId}
          onPress={() => onChoose(flow.id)}
        />
      ))}
    </View>
  );
}

function ProjectOption({
  name,
  selected,
  onPress,
}: StartChoice & { selected: boolean; onPress: () => void }) {
  const tap = useTap(onPress);
  return (
    <View gestureRecognizers={tap} layout={{ padding: Spacing[4] }}>
      <Text fontSize={14} lineHeight={18} color={selected ? Color.primary : Color.mutedForeground}>
        {name}
      </Text>
    </View>
  );
}

function ProjectRow({
  name,
  open,
  projects,
  projectId,
  onToggle,
  onChoose,
}: {
  name: string;
  open: boolean;
  projects: readonly StartChoice[];
  projectId: string;
  onToggle: () => void;
  onChoose: (id: string) => void;
}) {
  const tap = useTap(onToggle);
  return (
    <View
      layout={{ alignSelf: "stretch" }}
      style={{ background: Color.card, cornerRadius: Radius.xl }}
    >
      <View
        gestureRecognizers={tap}
        layout={{
          flexDirection: "row",
          alignItems: "center",
          gap: Spacing[2],
          padding: Spacing[4],
        }}
      >
        <Text layout={{ flex: 1 }} fontSize={14} lineHeight={18} color={Color.mutedForeground}>
          Project
        </Text>
        <Text fontSize={14} lineHeight={18} fontWeight="semibold" color={Color.foreground}>
          {name}
        </Text>
        <Text fontSize={16} color={Color.subtleForeground}>
          ›
        </Text>
      </View>
      {open
        ? projects.map((candidate) => (
            <ProjectOption
              key={candidate.id}
              id={candidate.id}
              name={candidate.name}
              selected={candidate.id === projectId}
              onPress={() => onChoose(candidate.id)}
            />
          ))
        : null}
    </View>
  );
}

function AddImageButton({ count, onPress }: { count: number; onPress: () => void }) {
  const tap = useTap(onPress);
  return (
    <View
      gestureRecognizers={tap}
      layout={{
        alignSelf: "center",
        flexDirection: "row",
        alignItems: "center",
        gap: Spacing[2],
        paddingHorizontal: Spacing[4],
        paddingVertical: Spacing[2],
        borderWidth: 1,
      }}
      style={{
        background: Color.accent,
        borderColor: Color.border,
        cornerRadius: Radius.pill,
      }}
    >
      <Image image={addImage} layout={{ width: 14, height: 14 }} />
      <Text fontSize={13} lineHeight={18} fontWeight="medium" color={Color.mutedForeground}>
        {count === 0 ? "Add image" : `Add image (${String(count)})`}
      </Text>
    </View>
  );
}

function SheetBody({ sheet, again }: { sheet: StartSheet; again: boolean }) {
  return (
    <ScrollView layout={{ flex: 1 }}>
      <ScrollViewContent layout={{ alignSelf: "stretch" }}>
        <View
          layout={{
            alignSelf: "stretch",
            gap: Spacing[4],
            padding: Spacing[4],
          }}
        >
          <Text fontSize={11} lineHeight={14} fontWeight="semibold" color={Color.subtleForeground}>
            FLOW
          </Text>
          <FlowChips flows={sheet.flows} flowId={sheet.flowId} onChoose={sheet.chooseFlow} />
          <ProjectRow
            name={sheet.projectName}
            open={sheet.choosingProject}
            projects={sheet.projects}
            projectId={sheet.projectId}
            onToggle={sheet.toggleProject}
            onChoose={sheet.chooseProject}
          />
          <TextInput
            defaultValue={sheet.prompt}
            multiline
            placeholder="Describe what the Run should do…"
            onTextChanged={(change) => sheet.changePrompt(change.text)}
            layout={{ height: 168, padding: Spacing[4] }}
            style={{ background: Color.card, cornerRadius: Radius.xl }}
          />
          {sheet.images.length > 0 ? (
            <View
              layout={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: Spacing[2],
              }}
            >
              {sheet.images.map((image) => (
                <ImageTile key={image.imageId} sha256={image.sha256} size={TILE} />
              ))}
            </View>
          ) : null}
          <AddImageButton count={sheet.images.length} onPress={sheet.attach} />
          {sheet.unreachable ? (
            <Text fontSize={13} lineHeight={18} color={Color.attention}>
              Server unreachable. You can start a Run once it is back.
            </Text>
          ) : null}
          {sheet.problem === null ? null : (
            <Text fontSize={13} lineHeight={18} color={Color.attention}>
              {sheet.problem}
            </Text>
          )}
          {again ? (
            <Text fontSize={12} lineHeight={16} color={Color.subtleForeground}>
              Starting again sends this Run's own prompt and image bytes again.
            </Text>
          ) : null}
        </View>
      </ScrollViewContent>
    </ScrollView>
  );
}

export function NewRunScreen() {
  const navigation = useNavigation<RunStack>();
  const { draft, again } = paramsOf(useRoute().params);
  const sheet = useStartSheet(draft, again === true);

  const start = () => {
    void sheet.start().then((run) => {
      if (run === null) return;
      navigation.pop();
      navigation.navigate("RunDetail", { runId: run.id });
    });
  };

  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <View
        layout={{
          flexDirection: "row",
          alignItems: "center",
          gap: Spacing[3],
          paddingHorizontal: Spacing[4],
          paddingTop: Spacing[4],
        }}
      >
        <HeaderButton glyph="✕" filled={false} onPress={() => navigation.pop()} />
        <Text
          layout={{ flex: 1 }}
          textAlign="center"
          fontSize={17}
          lineHeight={22}
          fontWeight="semibold"
          color={Color.foreground}
        >
          {again === true ? "New Run again" : "New Run"}
        </Text>
        <HeaderButton glyph="✓" filled enabled={!sheet.unreachable} onPress={start} />
      </View>
      <SheetBody sheet={sheet} again={again === true} />
    </View>
  );
}
