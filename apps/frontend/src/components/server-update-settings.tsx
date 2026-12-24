import { useMutationsAllowed } from "@/client-gate";
import { SettingsPage } from "./settings-page.tsx";
import { UpdateSettings, useSettingsUpdate } from "./update-settings.tsx";

export function ServerUpdateSettings() {
  const { server, setServerChannel, badge, action, phase, feedback } = useSettingsUpdate("server");
  const mutationsAllowed = useMutationsAllowed();
  return (
    <SettingsPage title="Server updates" badge={badge} action={action}>
      {feedback}
      {server && (
        <UpdateSettings
          version={server.application}
          channel={server.channel}
          update={server.update}
          disabled={phase === "downloading" || !mutationsAllowed}
          onChannelChange={(channel) => void setServerChannel(channel)}
        />
      )}
    </SettingsPage>
  );
}
