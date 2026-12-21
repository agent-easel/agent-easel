import { useEffect, useId, useState } from "react";
import { SegmentedChoice } from "./segmented-choice.tsx";
import { ChevronRight, Unplug } from "lucide-react";
import {
  runNumberText,
  type AgentCapabilities,
  type AgentModelCapability,
  type AgentModelOptionDescriptor,
  type AgentModelOptionValue,
  type AgentProviderCapability,
  type RunTitleDiagnostic,
  type RunTitleModel,
  type RunTitleSetting,
  type UpdateRunTitleSettingInput,
} from "@agent-easel/contracts";
import { buildOptions, optionAvailability, optionValue } from "@agent-easel/domain-validation";
import { ChoiceMenu } from "@/components/choice-menu";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "../api.ts";
import { MutationGate } from "../client-gate.tsx";
import { useClientScope } from "../client-scope.ts";
import { useSettingsNavigation } from "../settings-navigation.ts";
import { ModelOptionSelect } from "./execution-settings-fields.tsx";
import { modelOptionChoices } from "@/lib/agent-display";
import { dayAndTime } from "../time-format.ts";
import { ProblemCard } from "./problem-card.tsx";
import { SettingsDetailRow, SettingsGroup, SettingsPage, SettingsRow } from "./settings-page.tsx";
import { StatusBadge } from "./status-badge.tsx";

const rowChoiceClass = "h-8 w-55";

const errorMessage = (cause: unknown, fallback: string) =>
  cause instanceof ApiError
    ? [cause.message, ...cause.detail.issues.map((issue) => issue.message)].join(" ")
    : cause instanceof Error
      ? cause.message
      : fallback;

function useTitleSetting() {
  const [setting, setSetting] = useState<RunTitleSetting | null>(null);
  const [catalog, setCatalog] = useState<AgentCapabilities | null>();
  const [loadError, setLoadError] = useState("");
  const [loads, setLoads] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  useEffect(() => {
    let active = true;
    api.getRunTitleSetting().then(
      (value) => active && setSetting(value),
      (cause: unknown) =>
        active && setLoadError(errorMessage(cause, "AgentEasel could not read Run titles.")),
    );
    api.getAgentCapabilities().then(
      (value) => active && setCatalog(value),
      () => active && setCatalog(null),
    );
    return () => {
      active = false;
    };
  }, [loads]);
  const save = (next: UpdateRunTitleSettingInput) => {
    setSaving(true);
    setSaveError("");
    return api
      .updateRunTitleSetting(next)
      .then((value) => {
        setSetting(value);
        return true;
      })
      .catch((cause: unknown) => {
        setSaveError(errorMessage(cause, "AgentEasel could not save Run titles."));
        return false;
      })
      .finally(() => setSaving(false));
  };
  const retry = () => {
    setLoadError("");
    setLoads((n) => n + 1);
  };
  return {
    setting,
    catalog,
    loadError,
    saveError,
    saving,
    save,
    retry,
    clearSaveError: () => setSaveError(""),
  };
}

export function RunTitleSettings() {
  const host = useClientScope() === "host";
  const { setting, catalog, loadError, saveError, saving, save, retry, clearSaveError } =
    useTitleSetting();
  const [draft, setDraft] = useState<RunTitleSetting["mode"] | null>(null);
  const mode = draft ?? setting?.mode ?? "t3";
  const providers = catalog?.state === "ready" ? catalog.providers : null;
  const worker = titleWorker(providers, setting?.model);
  const choose = (next: RunTitleSetting["mode"], selection?: RunTitleModel) => {
    const model = selection ?? setting?.model ?? null;
    if (!setting) return;
    clearSaveError();
    if (setting.enabled && next === setting.mode && model === setting.model) {
      setDraft(null);
      return;
    }
    if (next === "direct" ? !setting.languageModel : !worker.model && model === setting.model) {
      setDraft(next);
      return;
    }
    void save({ enabled: true, mode: next, model }).then((saved) => {
      if (saved) setDraft(null);
    });
  };
  const toggle = (enabled: boolean) => {
    if (!setting) return;
    if (enabled) return choose(setting.mode);
    clearSaveError();
    setDraft(null);
    if (setting.enabled) void save({ enabled: false, mode: setting.mode, model: setting.model });
  };
  if (loadError) return <TitleReadError error={loadError} retry={retry} />;
  const checking = !setting || (mode === "t3" && catalog === undefined);
  return (
    <SettingsPage
      title="Run titles"
      hostManaged={!host && !checking}
      badge={<TitleSettingBadge checking={checking} unsaved={draft !== null} />}
    >
      {setting &&
        (host ? (
          <MutationGate>
            <HostTitleFields
              enabled={setting.enabled || draft !== null}
              setting={setting}
              worker={worker}
              providers={providers}
              catalogRead={catalog !== undefined}
              saving={saving}
              onToggle={toggle}
              mode={mode}

              onModeChange={choose}
              onModelChange={(model) => choose("t3", model)}
            />
          </MutationGate>
        ) : (
          <ReadOnlyTitles setting={setting} providers={providers ?? []} />
        ))}
      {saveError && (
        <ProblemCard tone="error" title="Couldn’t save Run titles" details={saveError}>
          The saved setting is unchanged. Try again in a moment.
        </ProblemCard>
      )}
      {setting?.diagnostic && <LatestResult diagnostic={setting.diagnostic} />}
    </SettingsPage>
  );
}

function TitleReadError({ error, retry }: { error: string; retry: () => void }) {
  return (
    <SettingsPage title="Run titles" action={<Button onClick={retry}>Try again</Button>}>
      <ProblemCard tone="error" title="Couldn’t read Run titles" details={error} />
    </SettingsPage>
  );
}

function TitleSettingBadge({ checking, unsaved }: { checking: boolean; unsaved: boolean }) {
  if (unsaved) return <StatusBadge kind="neutral">Not saved yet</StatusBadge>;
  return checking ? <StatusBadge kind="checking">Checking</StatusBadge> : null;
}

function titleWorker(
  providers: readonly AgentProviderCapability[] | null,
  saved: RunTitleModel | null | undefined,
) {
  const provider = providers?.find(
    (entry) => entry.reporting.supported && entry.providerInstanceId === saved?.providerInstanceId,
  );
  const offered = provider?.models.find((entry) => entry.id === saved?.modelId);
  const valid = saved?.modelOptions.every(
    (option) => optionAvailability(offered, option) === "available",
  );
  return { provider, model: valid ? offered : undefined };
}

type TitleFields = {
  mode: RunTitleSetting["mode"];
  setting: RunTitleSetting;
  onModeChange: (mode: RunTitleSetting["mode"]) => void;
  enabled: boolean;
  worker: ReturnType<typeof titleWorker>;
  providers: readonly AgentProviderCapability[] | null;
  catalogRead: boolean;
  saving: boolean;
  onToggle: (enabled: boolean) => void;
  onModelChange: (model: RunTitleModel) => void;
};

function fieldState({
  mode,
  setting,
  enabled,
  worker,
  providers,
  catalogRead,
  saving,
}: TitleFields) {
  const direct = mode === "direct";
  const showChoice = direct || enabled || setting.model !== null;
  const showWorker = !direct && showChoice;
  return {
    direct,
    showChoice,
    showWorker,
    needsModel: Boolean(showWorker && providers && setting.model && !worker.model),
    offline: showWorker && catalogRead && !providers,
    editable: enabled && !saving && providers !== null,
  };
}

function HostTitleFields(props: TitleFields) {
  const {
    mode,
    setting: { languageModel, model: saved },
    onModeChange,
    enabled,
    worker: { provider, model },
    providers,
    saving,
    onToggle,
    onModelChange,
  } = props;
  const savedDirect = props.setting.mode === "direct";
  const { direct, showChoice, showWorker, needsModel, offline, editable } = fieldState(props);
  const openSettings = useSettingsNavigation();
  const open = () => void openSettings({ tab: "chat-model" });
  const problemId = useId();
  return (
    <>
      <SettingsGroup label="Generation">
        <SettingsRow
          title="Generate Run titles"
          control={(text) => (
            <Switch
              aria-labelledby={text.title}
              checked={enabled}
              disabled={saving}
              onCheckedChange={onToggle}
            />
          )}
        />
        {showChoice && (
          <GenerationMode
            mode={mode}
            enabled={enabled}
            saving={saving}
            onModeChange={onModeChange}
          />
        )}
        {direct && (
          <LanguageModelRow
            enabled={enabled}
            languageModel={languageModel}
            savedDirect={savedDirect}
            open={open}
          />
        )}
        {showWorker && (
          <WorkerRows
            provider={provider}
            model={model}
            saved={saved}
            providers={providers}
            editable={editable}
            problemId={needsModel ? problemId : undefined}
            onModelChange={onModelChange}
          />
        )}
      </SettingsGroup>
      <TitleWarnings
        direct={direct}
        incomplete={!languageModel}
        savedDirect={savedDirect}
        open={open}
        offline={offline}
        needsModel={needsModel}
        problemId={problemId}
      />
    </>
  );
}

function GenerationMode({
  mode,
  enabled,
  saving,
  onModeChange,
}: {
  mode: RunTitleSetting["mode"];
  enabled: boolean;
  saving: boolean;
  onModeChange: (mode: RunTitleSetting["mode"]) => void;
}) {
  return (
    <SettingsRow
      title={workerLabel("Generate with", !enabled)}
      description={
        mode === "direct"
          ? "One short request to the Chat control model"
          : "A T3 Code thread for each title"
      }
      control={(text) => (
        <SegmentedChoice
          size="sm"
          labelledBy={text.title}
          options={[
            ["t3", "T3 Code"],
            ["direct", "Language model"],
          ]}
          value={mode}
          disabled={!enabled || saving}
          onChange={onModeChange}
        />
      )}
    />
  );
}

function TitleWarnings({
  direct,
  incomplete,
  savedDirect,
  open,
  offline,
  needsModel,
  problemId,
}: {
  direct: boolean;
  incomplete: boolean;
  savedDirect: boolean;
  open: () => void;
  offline: boolean;
  needsModel: boolean;
  problemId: string;
}) {
  return (
    <>
      {" "}
      {direct && incomplete && (
        <ProblemCard
          tone="attention"
          title={
            savedDirect ? "Run titles need the Language model" : "Set up the Language model first"
          }
          action={
            <Button variant="outline" size="sm" onClick={open}>
              Open Language model
            </Button>
          }
        >
          {savedDirect
            ? "New Runs keep their first line as the title until the Language model has a provider, base URL and model."
            : "This choice isn’t saved. Add a provider, base URL and model there, then choose it again."}
        </ProblemCard>
      )}
      {offline && <TitleConnectionProblem />}
      {needsModel && (
        <ProblemCard id={problemId} tone="attention" title="Run titles need a model">
          New Runs keep their first line as the title until you choose one.
        </ProblemCard>
      )}
    </>
  );
}

function LanguageModelRow({
  enabled,
  languageModel,
  savedDirect,
  open,
}: {
  enabled: boolean;
  languageModel: string | null;
  savedDirect: boolean;
  open: () => void;
}) {
  return (
    <SettingsRow
      title={
        <span className="flex items-center gap-2">
          {workerLabel("Model", !enabled)}
          {!languageModel && (
            <StatusBadge kind={savedDirect ? "attention" : "neutral"}>
              {savedDirect ? "Needs setup" : "Not set up"}
            </StatusBadge>
          )}
        </span>
      }
      control={
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-3 text-sm">
          <span className="truncate">{workerLabel(languageModel ?? "—", !enabled)}</span>
          {languageModel && (
            <button
              type="button"
              className="flex items-center gap-1 text-primary hover:underline focus-ring"
              onClick={open}
            >
              Open Language model
              <ChevronRight className="size-3" />
            </button>
          )}
        </div>
      }
    />
  );
}

function WorkerRows({
  provider,
  model,
  saved,
  providers,
  editable,
  problemId,
  onModelChange,
}: {
  provider: AgentProviderCapability | undefined;
  model: AgentModelCapability | undefined;
  saved: RunTitleModel | null;
  providers: readonly AgentProviderCapability[] | null;
  editable: boolean;
  problemId: string | undefined;
  onModelChange: (model: RunTitleModel) => void;
}) {
  const chooseProvider = (id: string) => {
    const first = providers?.find((entry) => entry.providerInstanceId === id)?.models[0];
    if (first)
      onModelChange({
        providerInstanceId: id,
        modelId: first.id,
        modelOptions: buildOptions(first.options, []),
      });
  };
  const chooseModel = (id: string) => {
    const next = provider?.models.find((entry) => entry.id === id);
    if (saved && next)
      onModelChange({
        ...saved,
        modelId: next.id,
        modelOptions: buildOptions(
          next.options,
          saved.modelOptions.filter((option) => optionAvailability(next, option) === "available"),
        ),
      });
  };
  return (
    <>
      <SettingsRow
        title={workerLabel("Provider", !editable)}
        control={
          <ChoiceMenu
            id="run-title-provider"
            label="Provider"
            value={provider?.providerInstanceId ?? ""}
            choices={providerChoices(providers ?? [])}
            onChange={chooseProvider}
            disabled={!editable}
            placeholder={providers ? "Choose a provider" : "—"}
            empty="T3 Code offers no providers"
            className={rowChoiceClass}
          />
        }
      />
      <SettingsRow
        title={
          <span className="flex flex-wrap items-center gap-2">
            {workerLabel("Model", !editable || !provider)}
            {problemId && <StatusBadge kind="attention">Needs a model</StatusBadge>}
          </span>
        }
        control={
          <ChoiceMenu
            id="run-title-model"
            label="Model"
            value={model?.id ?? ""}
            choices={(provider?.models ?? []).map((entry) => ({
              id: entry.id,
              label: entry.label ?? entry.id,
            }))}
            onChange={chooseModel}
            disabled={!editable || !provider}
            placeholder={provider || problemId ? "Choose a model" : "—"}
            describedBy={problemId}
            className={rowChoiceClass}
          />
        }
      />
      {saved &&
        model?.options?.map((descriptor) => (
          <OptionRow
            key={descriptor.id}
            descriptor={descriptor}
            model={saved}
            editable={editable}
            onChange={(value) =>
              onModelChange({
                ...saved,
                modelOptions: [
                  ...saved.modelOptions.filter((option) => option.id !== descriptor.id),
                  { id: descriptor.id, value },
                ],
              })
            }
          />
        ))}
    </>
  );
}

function workerLabel(name: string, disabled: boolean) {
  return <span className={disabled ? "text-muted-foreground" : undefined}>{name}</span>;
}

function TitleConnectionProblem() {
  const openSettings = useSettingsNavigation();
  return (
    <ProblemCard
      tone="neutral"
      icon={Unplug}
      title="AgentEasel can’t reach T3 Code"
      action={
        <Button
          variant="outline"
          size="sm"
          onClick={() => void openSettings({ tab: "connection" })}
        >
          Open T3 Code connection
        </Button>
      }
    >
      Provider and model choices load once T3 Code is connected.
    </ProblemCard>
  );
}

function providerChoices(providers: readonly AgentProviderCapability[]) {
  return providers
    .map((entry) => ({
      id: entry.providerInstanceId,
      label: entry.displayName ?? entry.providerInstanceId,
      disabled: !entry.reporting.supported || entry.models.length === 0,
      ...(!entry.reporting.supported ? { badge: "No AgentEasel reporting" } : {}),
    }))
    .sort((left, right) => Number(left.disabled) - Number(right.disabled));
}

function OptionRow({
  descriptor,
  model,
  editable,
  onChange,
}: {
  descriptor: AgentModelOptionDescriptor;
  model: RunTitleModel;
  editable: boolean;
  onChange: (value: AgentModelOptionValue["value"]) => void;
}) {
  const value = optionValue(model.modelOptions, descriptor);
  const disabled = !editable || (descriptor.values !== undefined && descriptor.values.length < 2);
  return (
    <SettingsRow
      title={
        <span className={disabled ? "text-muted-foreground" : undefined}>{descriptor.label}</span>
      }
      control={(text) =>
        descriptor.type === "boolean" ? (
          <Switch
            aria-labelledby={text.title}
            checked={Boolean(value)}
            disabled={disabled}
            onCheckedChange={onChange}
          />
        ) : (
          <ModelOptionSelect
            id={`run-title-option-${descriptor.id}`}
            label={descriptor.label}
            descriptor={descriptor}
            value={value}
            onChange={onChange}
            saving={disabled}
            className={rowChoiceClass}
          />
        )
      }
    />
  );
}

function ReadOnlyTitles({
  setting,
  providers,
}: {
  setting: RunTitleSetting;
  providers: readonly AgentProviderCapability[];
}) {
  const provider = providers.find(
    (entry) => entry.providerInstanceId === setting.model?.providerInstanceId,
  );
  const model = provider?.models.find((entry) => entry.id === setting.model?.modelId);
  const options = setting.model?.modelOptions ?? [];
  const names =
    model?.options?.flatMap((descriptor) => {
      const option = options.find((item) => item.id === descriptor.id);
      if (!option || optionAvailability(model, option) !== "available") return [];
      if (descriptor.type === "boolean") return option.value ? [descriptor.label] : [];
      return [
        modelOptionChoices(descriptor).find(
          ({ id }) =>
            id === (descriptor.values ? JSON.stringify(option.value) : String(option.value)),
        )?.label ?? String(option.value),
      ];
    }) ?? [];
  return (
    <SettingsGroup label="Generation">
      <SettingsDetailRow label="Generate Run titles" value={setting.enabled ? "On" : "Off"} />
      <SettingsDetailRow
        label="Generate with"
        value={setting.mode === "direct" ? "Language model" : "T3 Code"}
      />
      {setting.mode === "direct" ? (
        <SettingsDetailRow label="Model" value={setting.languageModel ?? "—"} />
      ) : (
        <SettingsDetailRow
          label="Worker"
          value={
            model
              ? [provider?.displayName, model.label, ...names].filter(Boolean).join(" · ") || "—"
              : "—"
          }
        />
      )}
    </SettingsGroup>
  );
}

const diagnosticOutcomes: Record<RunTitleDiagnostic["outcome"], string> = {
  skipped: "Title generation was skipped",
  failed: "Title generation failed",
  "timed-out": "Title generation timed out",
};

function LatestResult({ diagnostic }: { diagnostic: RunTitleDiagnostic }) {
  const run =
    diagnostic.runNumber === null ? "A Run" : `Run ${runNumberText(diagnostic.runNumber)}`;
  return (
    <ProblemCard
      tone="neutral"
      title={`${run} kept its first-line title`}
      details={diagnostic.message}
    >
      {diagnosticOutcomes[diagnostic.outcome]} · {dayAndTime(diagnostic.recordedAt)}
    </ProblemCard>
  );
}
