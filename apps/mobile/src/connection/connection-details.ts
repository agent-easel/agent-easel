import type { PairingState } from "../access/pairing-session.ts";

type Paired = Extract<PairingState, { step: "paired" }>;

export interface ConnectionCheck {
  readonly reachable: boolean | null;
  readonly version: string | null;
}

export interface DetailRow {
  readonly label: string;
  readonly value: string;
  readonly verified?: true;
}

export interface ConnectionDetails {
  readonly host: string;
  readonly status: {
    readonly kind: "connected" | "unreachable" | "checking";
    readonly label: string;
  };
  readonly server: readonly DetailRow[];
  readonly phone: readonly DetailRow[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const UNKNOWN = "—";

const two = (value: number) => String(value).padStart(2, "0");

function pairedDate(iso: string | undefined): string {
  const date = iso === undefined ? undefined : new Date(iso);
  if (date === undefined || Number.isNaN(date.getTime())) return UNKNOWN;
  return `${String(date.getDate())} ${MONTHS[date.getMonth()]} ${String(date.getFullYear())}, ${two(date.getHours())}:${two(date.getMinutes())}`;
}

const STATUS = {
  connected: { kind: "connected", label: "Connected" },
  unreachable: { kind: "unreachable", label: "Not reachable" },
  checking: { kind: "checking", label: "Checking…" },
} as const;

export function connectionDetails(paired: Paired, check: ConnectionCheck): ConnectionDetails {
  const second = paired.origins
    .map((origin) => new URL(origin).host)
    .find((address) => address !== paired.server.address);
  return {
    host: paired.server.name,
    status:
      check.reachable === null
        ? STATUS.checking
        : check.reachable
          ? STATUS.connected
          : STATUS.unreachable,
    server: [
      { label: "Address", value: paired.server.address },
      ...(second === undefined ? [] : [{ label: "Address 2", value: second }]),
      { label: "Certificate", value: "Verified", verified: true as const },
      { label: "Version", value: check.version ?? UNKNOWN },
    ],
    phone: [
      { label: "Name", value: paired.label },
      { label: "Paired", value: pairedDate(paired.pairedAt) },
    ],
  };
}
