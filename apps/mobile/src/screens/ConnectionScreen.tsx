import { useCallback, useMemo, useState, type ReactNode } from "react";
import { ScreenHeader } from "app-platformchrome";
import { Platform } from "nitro-ui-core";
import { useNavigation } from "nitro-ui-navigation";
import {
  Image,
  ScrollView,
  ScrollViewContent,
  TapGestureRecognizer,
  Text,
  View,
  type ImageProps,
} from "nitro-ui-renderer";
import { usePairing } from "../access/pairing-context.ts";
import back from "../assets/icons/arrow-left.svg";
import lockVerified from "../assets/icons/lock-verified.svg";
import serverMonitor from "../assets/icons/server-monitor.svg";
import unplug from "../assets/icons/unplug.svg";
import {
  connectionDetails,
  type ConnectionDetails,
  type DetailRow,
} from "../connection/connection-details.ts";
import { useConnectionCheck } from "../connection/use-connection-check.ts";
import { Color, Spacing } from "../theme/tokens.ts";
import type { RunStack } from "./run-routes.ts";

const ios = Platform.OS === "ios";
const cardRadius = ios ? 22 : 16;
const ROW_PADDING = 13;

const STATUS_COLOR = {
  connected: Color.success,
  unreachable: Color.attention,
  checking: Color.mutedForeground,
} as const;

export function ConnectionScreen() {
  const { state, session } = usePairing();
  const navigation = useNavigation<RunStack>();
  const check = useConnectionCheck();
  const [leaving, setLeaving] = useState(false);
  const disconnect = useCallback(() => {
    if (leaving) return;
    setLeaving(true);
    void session.disconnect().finally(() => setLeaving(false));
  }, [leaving, session]);
  if (state.step !== "paired") return null;
  const details = connectionDetails(state, check);
  return (
    <View layout={{ flex: 1 }} style={{ background: Color.background }}>
      <ScreenHeader
        title="Connection"
        tintColor={Color.foreground}
        navigation={
          ios
            ? { id: "back", label: "Back", sfSymbol: "chevron.left" }
            : { id: "back", label: "Back", icon: back }
        }
        onAction={() => navigation.goBack()}
      />
      <ScrollView layout={{ flex: 1 }} contentInsetAdjustmentBehavior="always">
        <ScrollViewContent
          layout={{
            alignSelf: "stretch",
            gap: Spacing[3],
            padding: Spacing[4],
            paddingBottom: Spacing[8],
          }}
        >
          <Hero details={details} />
          <Group heading="Server" rows={details.server} />
          <Group heading="This phone" rows={details.phone} />
          <Footnote>
            The computer can revoke this phone at any time in Settings → Devices & access.
          </Footnote>
          <DisconnectRow onPress={disconnect} />
          <Footnote>Removes the access key from this phone. You’ll need to pair again.</Footnote>
        </ScrollViewContent>
      </ScrollView>
    </View>
  );
}

function Hero({ details }: { details: ConnectionDetails }) {
  return (
    <View
      layout={{
        alignItems: "center",
        gap: Spacing[1.5],
        paddingTop: Spacing[4],
        paddingBottom: Spacing[1.5],
      }}
    >
      <View layout={{ padding: Spacing[4] }} style={{ background: Color.card, cornerRadius: 20 }}>
        <Image image={serverMonitor} layout={{ width: 30, height: 30 }} />
      </View>
      <Text fontSize={20} fontWeight="semibold" color={Color.foreground} numberOfLines={1}>
        {details.host}
      </Text>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: Spacing[1.5] }}>
        <View
          layout={{ width: 8, height: 8 }}
          style={{ background: STATUS_COLOR[details.status.kind], cornerRadius: 4 }}
        />
        <Text fontSize={14} fontWeight="medium" color={STATUS_COLOR[details.status.kind]}>
          {details.status.label}
        </Text>
      </View>
    </View>
  );
}

function Group({ heading, rows }: { heading: string; rows: readonly DetailRow[] }) {
  return (
    <View layout={{ gap: Spacing[2], paddingTop: Spacing[2] }}>
      <Text
        fontSize={ios ? 12 : 14}
        fontWeight={ios ? "regular" : "medium"}
        color={ios ? Color.subtleForeground : Color.primary}
        layout={{ paddingLeft: ios ? Spacing[4] : Spacing[1] }}
      >
        {ios ? heading.toUpperCase() : heading}
      </Text>
      <Card>
        {rows.map((row, index) => (
          <View key={row.label}>
            {index > 0 ? <Separator /> : null}
            <DetailLine row={row} />
          </View>
        ))}
      </Card>
    </View>
  );
}

function DetailLine({ row }: { row: DetailRow }) {
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: Spacing[3],
        paddingVertical: ROW_PADDING,
      }}
    >
      {row.verified ? <RowIcon image={lockVerified} /> : null}
      <Text fontSize={16} color={Color.foreground} layout={{ flex: 1 }}>
        {row.label}
      </Text>
      <Text
        fontSize={16}
        color={row.verified ? Color.success : Color.mutedForeground}
        numberOfLines={1}
        layout={{ flexShrink: 1 }}
      >
        {row.value}
      </Text>
    </View>
  );
}

function DisconnectRow({ onPress }: { onPress: () => void }) {
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer();
    gesture.onTap = onPress;
    return [gesture];
  }, [onPress]);
  return (
    <Card>
      <View
        gestureRecognizers={tap}
        layout={{
          flexDirection: "row",
          alignItems: "center",
          gap: Spacing[3],
          paddingVertical: ROW_PADDING,
        }}
      >
        <RowIcon image={unplug} />
        <Text fontSize={16} fontWeight="medium" color={Color.destructive} layout={{ flex: 1 }}>
          Disconnect this phone
        </Text>
      </View>
    </Card>
  );
}

function RowIcon({ image }: { image: ImageProps["image"] }) {
  return (
    <View layout={{ width: 18, height: 18 }}>
      <Image image={image} layout={{ width: 16, height: 16 }} />
    </View>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <View
      layout={{ overflow: "hidden", paddingHorizontal: Spacing[4] }}
      style={{ background: Color.card, cornerRadius: cardRadius }}
    >
      {children}
    </View>
  );
}

function Separator() {
  return <View layout={{ height: 1 }} style={{ background: Color.border }} />;
}

function Footnote({ children }: { children: string }) {
  return (
    <Text
      fontSize={13}
      color={Color.subtleForeground}
      layout={{ paddingHorizontal: ios ? Spacing[4] : Spacing[1] }}
    >
      {children}
    </Text>
  );
}
