import { useCallback, useState } from "react";
import { ScreenHeader, confirmDestructive } from "app-platformchrome";
import { useNavigation } from "nitro-ui-navigation";
import { Image, ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";
import { usePairing } from "../access/pairing-context.ts";
import lockVerified from "../assets/icons/lock-verified.svg";
import serverMonitor from "../assets/icons/server-monitor.svg";
import unplug from "../assets/icons/unplug.svg";
import { Card, CardRows } from "../components/Card.tsx";
import { DestructiveRow, RowIcon, ValueRow } from "../components/Row.tsx";
import { SectionHeading } from "../components/SectionHeading.tsx";
import {
  connectionDetails,
  type ConnectionDetails,
  type DetailRow,
} from "../connection/connection-details.ts";
import { useConnectionCheck } from "../connection/use-connection-check.ts";
import { Color, Spacing } from "../theme/tokens.ts";
import type { RunStack } from "./run-routes.ts";

const STATUS_COLOR = {
  connected: Color.success,
  unreachable: Color.attention,
  checking: Color.mutedForeground,
} as const;

const DISCONNECT = {
  title: "Disconnect this phone?",
  message: "Removes the access key from this phone. You’ll need to pair again.",
  confirmLabel: "Disconnect",
  cancelLabel: "Cancel",
};

export function ConnectionScreen() {
  const { state, session } = usePairing();
  const navigation = useNavigation<RunStack>();
  const check = useConnectionCheck();
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const disconnect = useCallback(() => {
    if (leaving) return;
    setLeaving(true);
    setFailed(false);
    void confirmDestructive(DISCONNECT)
      .then((confirmed) => (confirmed ? session.disconnect() : undefined))
      .catch(() => setFailed(true))
      .finally(() => setLeaving(false));
  }, [leaving, session]);
  if (state.step !== "paired") return null;
  const details = connectionDetails(state, check);
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader
        title="Connection"
        tintColor={Color.foreground}
        onBack={() => navigation.goBack()}
      />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="always">
        <ScrollViewContent
          layout={{
            alignSelf: "stretch",
            gap: Spacing[5],
            paddingTop: Spacing[2],
            paddingHorizontal: Spacing[4],
            paddingBottom: Spacing[8],
          }}
        >
          <Hero details={details} />
          <Group heading="Server" rows={details.server} />
          <View layout={{ alignSelf: "stretch", gap: Spacing[2] }}>
            <Group heading="This phone" rows={details.phone} />
            <Text fontSize={13} lineHeight={18} color={Color.mutedForeground}>
              The computer can revoke this phone at any time in Settings → Devices & access.
            </Text>
          </View>
          <Card>
            <DestructiveRow
              icon={<RowIcon image={unplug} />}
              label="Disconnect this phone"
              onPress={disconnect}
            />
          </Card>
          {failed ? (
            <Text fontSize={14} lineHeight={19} color={Color.destructive}>
              Couldn’t disconnect this phone. Try again.
            </Text>
          ) : null}
        </ScrollViewContent>
      </ScrollView>
    </View>
  );
}

function Hero({ details }: { details: ConnectionDetails }) {
  return (
    <View layout={{ alignSelf: "stretch", alignItems: "center", gap: Spacing[2] }}>
      <View layout={{ padding: Spacing[4] }} style={{ background: Color.card, cornerRadius: 20 }}>
        <Image image={serverMonitor} layout={{ width: 30, height: 30 }} />
      </View>
      <Text
        fontSize={22}
        lineHeight={28}
        fontWeight="semibold"
        color={Color.foreground}
        numberOfLines={1}
      >
        {details.host}
      </Text>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: Spacing[1.5] }}>
        <View
          layout={{ width: 8, height: 8 }}
          style={{ background: STATUS_COLOR[details.status.kind], cornerRadius: 4 }}
        />
        <Text
          fontSize={15}
          lineHeight={20}
          fontWeight="medium"
          color={STATUS_COLOR[details.status.kind]}
        >
          {details.status.label}
        </Text>
      </View>
    </View>
  );
}

function Group({ heading, rows }: { heading: string; rows: readonly DetailRow[] }) {
  return (
    <View layout={{ alignSelf: "stretch", gap: Spacing[2] }}>
      <SectionHeading label={heading} />
      <CardRows
        items={rows}
        keyOf={(row) => row.label}
        render={(row) => (
          <ValueRow
            icon={row.verified ? <RowIcon image={lockVerified} /> : undefined}
            label={row.label}
            value={row.value}
            valueColor={row.verified ? Color.success : Color.foreground}
          />
        )}
      />
    </View>
  );
}
