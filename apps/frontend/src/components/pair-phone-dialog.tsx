import { useEffect, useState } from "react";
import type { PhonePairing } from "@agent-easel/contracts";
import { encode } from "uqr";
import { MutationGate } from "@/client-gate";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { api } from "../api.ts";
import { ProblemCard } from "./problem-card.tsx";

function PairingCode({ payload, expired }: { payload: string; expired: boolean }) {
  const { data, size } = encode(payload, { border: 0 });
  const modules = data.flatMap((row, y) =>
    row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : [])),
  );
  return (
    <div className="rounded-xl bg-white p-4">
      <svg
        role="img"
        aria-label={expired ? "Expired pairing code" : "Pairing code"}
        viewBox={`0 0 ${size} ${size}`}
        shapeRendering="crispEdges"
        className={expired ? "size-50 opacity-10" : "size-50"}
      >
        <path d={modules.join("")} fill="black" />
      </svg>
    </div>
  );
}

type ReceivedPairing = PhonePairing & { readonly receivedAt: number };

const remaining = ({ receivedAt, expiresInMs }: ReceivedPairing, now: number) =>
  Math.max(0, Math.ceil((receivedAt + expiresInMs - now) / 1000));

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function PhonePairingBody({ pairing }: { pairing: ReceivedPairing }) {
  const seconds = remaining(pairing, useNow());
  const expired = seconds === 0;
  return (
    <div className="flex flex-col items-center gap-4">
      <PairingCode payload={pairing.payload} expired={expired} />
      <p className="text-xs text-subtle-foreground">
        {pairing.address} · certificate pinned in the code
      </p>
      <p className="text-xs font-medium text-muted-foreground">
        {expired
          ? "Code expired · choose New code"
          : `Code expires in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} · single use`}
      </p>
    </div>
  );
}

export function PairPhoneButton() {
  const [open, setOpen] = useState(false);
  const [pairing, setPairing] = useState<ReceivedPairing | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const issue = () => {
    setBusy(true);
    setError("");
    void api
      .createPhonePairing()
      .then(
        (issued) => setPairing({ ...issued, receivedAt: Date.now() }),
        (cause: unknown) => {
          setPairing(null);
          setError(cause instanceof Error ? cause.message : String(cause));
        },
      )
      .finally(() => setBusy(false));
  };
  const close = () => {
    setOpen(false);
    setPairing(null);
  };
  return (
    <>
      <MutationGate>
        <Button
          variant="outline"
          onClick={() => {
            setOpen(true);
            issue();
          }}
        >
          Pair a phone
        </Button>
      </MutationGate>
      {open && (
        <Dialog open onOpenChange={(next) => !next && close()}>
          <DialogContent
            title="Pair a phone"
            description="Open the AgentEasel app on your phone and scan this code. You approve the phone below once it connects."
            actions={
              <>
                <MutationGate>
                  <Button variant="outline" disabled={busy} onClick={issue}>
                    New code
                  </Button>
                </MutationGate>
                <Button onClick={close}>Done</Button>
              </>
            }
          >
            {error && (
              <ProblemCard tone="error" title="Couldn’t create a pairing code" details={error} />
            )}
            {pairing && <PhonePairingBody key={pairing.payload} pairing={pairing} />}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
