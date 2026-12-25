import { useState } from "react";
import { errorMessage } from "./api.ts";

export function useRequest(describe: typeof errorMessage = errorMessage) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send(request: () => Promise<unknown>, fallback: string) {
    setBusy(true);
    setError("");
    return await request()
      .then(() => true)
      .catch((cause: unknown) => {
        setError(describe(cause, fallback));
        return false;
      })
      .finally(() => setBusy(false));
  }
  return { busy, error, send };
}
