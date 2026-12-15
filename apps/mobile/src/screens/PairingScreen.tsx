import { Platform } from "nitro-ui-core";
import { Image, Text, View, type ImageProps } from "nitro-ui-renderer";
import { usePairing } from "../access/pairing-context.ts";
import type { PairedServer } from "../access/pairing-record.ts";
import type { PairingState } from "../access/pairing-session.ts";
import ellipsis from "../assets/icons/ellipsis.svg";
import lock from "../assets/icons/lock.svg";
import monitor from "../assets/icons/monitor.svg";
import smartphone from "../assets/icons/smartphone.svg";
import { Button } from "../components/Button.tsx";
import { CenteredScreen, ScreenBody, ScreenTitle } from "../components/CenteredScreen.tsx";
import { ProgressDots } from "../components/ProgressDots.tsx";
import { Color, Spacing } from "../theme/tokens.ts";
import { useFollowPairing } from "./routes.ts";

const ios = Platform.OS === "ios";
const cardRadius = ios ? 22 : Spacing[4];

function Tile({ icon }: { icon: ImageProps["image"] }) {
  return (
    <View
      layout={{
        width: 64,
        height: 64,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
      }}
      style={{ background: Color.card, borderColor: Color.border, cornerRadius: 18 }}
    >
      <Image
        image={icon}
        layout={{ width: 28, height: 28 }}
        style={{ tintColor: Color.foreground }}
      />
    </View>
  );
}

function ServerCard({
  server,
  detail,
  verified,
}: {
  server: PairedServer;
  detail: string;
  verified: boolean;
}) {
  return (
    <View
      layout={{
        alignSelf: "stretch",
        flexDirection: "row",
        alignItems: "center",
        gap: Spacing[3],
        padding: Spacing[4],
        borderWidth: 1,
      }}
      style={{ background: Color.card, borderColor: Color.border, cornerRadius: cardRadius }}
    >
      <Image
        image={lock}
        layout={{ width: 20, height: 20 }}
        style={{ tintColor: verified ? Color.success : Color.mutedForeground }}
      />
      <View layout={{ flex: 1, gap: 2 }}>
        <Text fontSize={16} fontWeight="semibold" color={Color.foreground} numberOfLines={1}>
          {server.name}
        </Text>
        <Text fontSize={14} color={Color.mutedForeground} numberOfLines={1}>
          {detail}
        </Text>
      </View>
    </View>
  );
}

const groups = (fingerprint: string) =>
  fingerprint.split(":").reduce<string[]>((lines, pair, index) => {
    if (index % 8 === 0) lines.push(pair);
    else lines[lines.length - 1] += ` ${pair}`;
    return lines;
  }, []);

function Confirm({ state }: { state: Extract<PairingState, { step: "confirm" }> }) {
  const { session } = usePairing();
  const mismatch =
    state.expectedFingerprint !== null && state.expectedFingerprint !== state.fingerprint;
  return (
    <CenteredScreen
      actions={
        <>
          {mismatch ? null : (
            <Button
              variant="primary"
              label="Fingerprints match"
              icon={lock}
              onPress={() => session.confirm()}
            />
          )}
          <Button
            variant="secondary"
            label="Cancel"

            onPress={() => void session.cancel()}
          />
        </>
      }
    >
      <Tile icon={lock} />
      <ScreenTitle>Compare the certificate</ScreenTitle>
      <ScreenBody>
        {mismatch
          ? "This server's certificate doesn't match the fingerprint in the address. Nothing was sent."
          : "Check that these characters match Settings → Devices & access on your computer. Nothing is sent until you confirm."}
      </ScreenBody>
      <ServerCard server={state.server} detail={state.server.address} verified={false} />
      <View
        layout={{ alignSelf: "stretch", gap: Spacing[1], padding: Spacing[4], borderWidth: 1 }}
        style={{
          background: Color.card,
          borderColor: mismatch ? Color.destructive : Color.border,
          cornerRadius: cardRadius,
        }}
      >
        {groups(state.fingerprint).map((line) => (
          <Text key={line} fontSize={15} textAlign="center" color={Color.foreground}>
            {line}
          </Text>
        ))}
      </View>
    </CenteredScreen>
  );
}

function Waiting({ state }: { state: Extract<PairingState, { step: "waiting" }> }) {
  const { session } = usePairing();
  return (
    <CenteredScreen
      actions={<Button variant="secondary" label="Cancel" onPress={() => void session.cancel()} />}
    >
      <View layout={{ flexDirection: "row", alignItems: "center", gap: Spacing[3] }}>
        <Tile icon={smartphone} />
        <Image
          image={ellipsis}
          layout={{ width: 24, height: 24 }}
          style={{ tintColor: Color.statusWaiting }}
        />
        <Tile icon={monitor} />
      </View>
      <ScreenTitle>Approve this phone on your computer</ScreenTitle>
      <ScreenBody>{`AgentEasel shows a request from “${state.label}”. Approve it there to continue.`}</ScreenBody>
      <ServerCard
        server={state.server}
        detail={`${state.server.address} · certificate verified`}
        verified
      />
      <View layout={{ flexDirection: "row", alignItems: "center", gap: Spacing[3] }}>
        <ProgressDots />
        <Text fontSize={15} color={Color.statusWaiting}>
          Waiting for approval…
        </Text>
      </View>
    </CenteredScreen>
  );
}

function Failed({ state }: { state: Extract<PairingState, { step: "failed" }> }) {
  const { session } = usePairing();
  return (
    <CenteredScreen
      actions={
        <>
          {state.canRetry ? (
            <Button
              variant="primary"
              label="Try again"
              icon={lock}
              onPress={() => session.retry()}
            />
          ) : null}
          <Button variant="secondary" label="Back" onPress={() => void session.cancel()} />
        </>
      }
    >
      <Tile icon={lock} />
      <ScreenTitle>This phone isn't paired</ScreenTitle>
      <ScreenBody>{state.message}</ScreenBody>
    </CenteredScreen>
  );
}

function Checking() {
  const { session } = usePairing();
  return (
    <CenteredScreen
      actions={<Button variant="secondary" label="Cancel" onPress={() => void session.cancel()} />}
    >
      <ProgressDots />
      <ScreenBody>Checking the server…</ScreenBody>
    </CenteredScreen>
  );
}

export function PairingScreen() {
  const { state } = usePairing();
  useFollowPairing(state);
  switch (state.step) {
    case "confirm":
      return <Confirm state={state} />;
    case "waiting":
      return <Waiting state={state} />;
    case "failed":
      return <Failed state={state} />;
    case "idle":
    case "checking":
    case "paired":
      return <Checking />;
  }
}
