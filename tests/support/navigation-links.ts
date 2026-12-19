import type { Browser } from "@e2e-dev/web";

export async function mcp(base: string | undefined, name: string, args: Record<string, unknown>) {
  const response = await fetch(new URL("/mcp", base), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const text = await response.text();
  const event = text.split("\n").find((line) => line.startsWith("data: "));
  const reply = JSON.parse(event ? event.slice(6) : text);
  if (reply.error || reply.result.isError) throw new Error(JSON.stringify(reply));
  return JSON.parse(reply.result.content[0].text);
}

export function changedLinkContext(value: string, key: string, replacement: string) {
  const url = new URL(value);
  const fragment = new URL(`/${url.hash.slice(1)}`, "https://fragment.invalid");
  fragment.searchParams.set(key, replacement);
  url.hash = fragment.pathname.slice(1) + fragment.search;
  return url.href;
}

export async function recheckLinkRead(browser: Browser, path: string) {
  await browser.route(path, async (route) => {
    await route.fulfill({
      status: 401,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ok: false,
        error: { code: "unauthorized", message: "Recheck access.", issues: [] },
      }),
    });
    await browser.unroute(path);
  });
}
