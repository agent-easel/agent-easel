import { runNumberText, type RunNavigationEntry } from "@agent-easel/contracts";
import { MutationGate } from "@/client-gate";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { api } from "../api.ts";
import { Button } from "./ui/button";
import { Dialog, DialogContent } from "./ui/dialog";
import { useRequest } from "../use-request.ts";

/**
 * Archive is final, so every entry point confirms it here. An archived Run leaves navigation, so
 * archiving the open Run returns to the composer.
 */
export function ArchiveRunDialog({
  run,
  entry,
  onClose,
  returnFocusId,
}: {
  run: { readonly id: string; readonly title: string };
  entry: RunNavigationEntry | undefined;
  onClose: () => void;
  /** Receives focus when the dialog closes, if it is still on the page. */
  returnFocusId?: string | undefined;
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const decisionNames = [
    ...new Set(
      entry?.attention.matters.flatMap((matter) =>
        matter.kind === "human" && matter.blockName ? [`“${matter.blockName}”`] : [],
      ),
    ),
  ];
  const findAgain =
    typeof entry?.number === "number" ? `${runNumberText(entry.number)} or its title` : "its title";
  const description = decisionNames.length
    ? `Archiving cancels the pending ${decisionNames.join(", ")} ${decisionNames.length === 1 ? "decision" : "decisions"}; find the Run again in the command palette by ${findAgain}.`
    : `Find this Run again in the command palette by ${findAgain}.`;
  const { busy, error, send } = useRequest();
  const archive = () =>
    send(
      () =>
        api.archiveRun(run.id).then(() => {
          onClose();
          if (pathname === `/runs/${run.id}`) void navigate({ to: "/runs/new" });
        }),
      "Could not archive the Run.",
    );
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent
        title={<>Archive “{run.title}”?</>}
        description={description}
        actions={
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <MutationGate>
              <Button type="button" variant="danger" disabled={busy} onClick={() => void archive()}>
                {busy ? "Archiving…" : "Archive Run"}
              </Button>
            </MutationGate>
          </>
        }
        closeDisabled={busy}
        onCloseAutoFocus={(event) => {
          const target = returnFocusId && document.getElementById(returnFocusId);
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
      >
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
