import { MutationGate, useMutationsAllowed } from "../client-gate.tsx";
import { useState, type FormEvent } from "react";
import { TASK_TITLE_LIMIT } from "@agent-easel/domain-validation";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Dialog, DialogContent } from "./ui/dialog";
import { errorMessage } from "../api.ts";
export function RenameDialog({
  id,
  title: initialTitle,
  kind,
  description,
  save,
  onClose,
}: {
  id: string;
  title: string;
  kind: "Run" | "draft";
  description: string;
  save: (title: string) => Promise<void>;
  onClose: () => void;
}) {
  const mutationsAllowed = useMutationsAllowed();
  const [title, setTitle] = useState(initialTitle);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!mutationsAllowed) return;
    setBusy(true);
    return await save(title)
      .then(() => {
        onClose();
      })
      .catch((error: unknown) => {
        setError(errorMessage(error, `Could not rename ${kind}.`));
      })
      .finally(() => {
        setBusy(false);
      });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        title={<>Rename {kind}</>}
        description={description}
        actions={
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <MutationGate>
              <Button disabled={busy || !title.trim()}>Save title</Button>
            </MutationGate>
          </>
        }
        onSubmit={(event) => void submit(event)}
        closeDisabled={busy}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target =
            document.getElementById(`run-row-${id}`) ??
            document.querySelector<HTMLElement>("[data-app-main]");
          target?.focus({ preventScroll: true });
        }}
      >
        <Label htmlFor="rename-run-title">{kind === "Run" ? "Run title" : "Draft title"}</Label>
        <Input
          id="rename-run-title"
          autoFocus
          required
          maxLength={TASK_TITLE_LIMIT}
          disabled={busy}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        {error && <p role="alert">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
