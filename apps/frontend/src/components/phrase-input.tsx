import { useRef, useState } from "react";
import { X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const withoutRepeats = (phrases: readonly string[]) => [...new Set(phrases)];

export function PhraseInput({
  label,
  phrases,
  limit,
  maxLength,
  problem = {},
  onChange,
}: {
  label: string;
  phrases: readonly string[];
  limit: number;
  maxLength: number;
  problem?: { readonly "aria-invalid"?: true; readonly "aria-describedby"?: string };
  onChange: (phrases: readonly string[]) => void;
}) {
  const [typed, setTyped] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const text = typed.trim();
  const typing = text !== "" && phrases.at(-1) === text;
  const chips = typing ? phrases.slice(0, -1) : phrases;
  const commit = () => {
    setTyped("");
    if (typing && chips.includes(text)) onChange(withoutRepeats(phrases));
  };
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex min-h-7 min-w-0 cursor-text flex-wrap items-center gap-1 rounded-md border border-input bg-background px-1 py-0.75 transition-[color,box-shadow] has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-[3px] has-[input:focus-visible]:ring-ring/50",
        problem["aria-invalid"] && "border-destructive",
      )}
      onClick={() => field.current?.focus()}
    >
      {chips.map((phrase, index) => (
        <Badge
          key={`${index}:${phrase}`}
          variant="secondary"
          className="h-5 max-w-full shrink rounded-sm pr-0.5 pl-1.5 text-xs text-foreground"
        >
          <span className="truncate whitespace-pre">{phrase}</span>
          <button
            type="button"
            aria-label={`Remove ${phrase}`}
            className="rounded-sm p-0.5 text-muted-foreground outline-none hover:text-foreground focus-ring disabled:pointer-events-none"
            onClick={() => onChange(phrases.toSpliced(index, 1))}
          >
            <X aria-hidden className="size-3" />
          </button>
        </Badge>
      ))}
      {chips.length < limit && (
        <input
          ref={field}
          aria-label={`${label}: add a phrase`}
          {...problem}
          className="h-5 min-w-12 flex-1 bg-transparent px-1 text-xs outline-none placeholder:text-subtle-foreground"
          placeholder={chips.length ? "" : "Add a phrase"}
          maxLength={maxLength}
          value={typing || !text ? typed : ""}
          onChange={(event) => {
            const next = event.target.value;
            setTyped(next);
            onChange(next.trim() ? [...chips, next.trim()] : chips);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            } else if (event.key === "Backspace" && !typed && chips.length) {
              event.preventDefault();
              onChange(chips.slice(0, -1));
            }
          }}
        />
      )}
    </div>
  );
}
