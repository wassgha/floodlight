"use client";

import { useRef, useState } from "react";
import { useI18n } from "./I18nProvider";

type Client = "Claude Desktop" | "Codex" | "Other";
type Launch = Awaited<ReturnType<NonNullable<Window["floodlightDesktop"]>["getMcpConfig"]>>;

function configuration(client: Client, launch: Launch) {
  if (client === "Claude Desktop") return JSON.stringify({ mcpServers: { floodlight: launch } }, null, 2);
  if (client === "Other") return JSON.stringify({ floodlight: launch }, null, 2);
  const lines = ["[mcp_servers.floodlight]", "command = " + JSON.stringify(launch.command),
    "args = " + JSON.stringify(launch.args)];
  if (launch.env) {
    lines.push("[mcp_servers.floodlight.env]");
    for (const [key, value] of Object.entries(launch.env)) lines.push(key + " = " + JSON.stringify(value));
  }
  return lines.join("\n");
}

export default function McpSetup() {
  const { t } = useI18n();
  const codeRef = useRef<HTMLPreElement>(null);
  const [client, setClient] = useState<Client>("Claude Desktop");
  const [launch, setLaunch] = useState<Launch>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);
  async function prepare(selected: Client) {
    setClient(selected);
    setCopied(false);
    setError(false);
    if (launch) return;
    setBusy(true);
    try {
      setLaunch(await window.floodlightDesktop!.getMcpConfig());
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const snippet = launch && configuration(client, launch);
  return (
    <>
      <h1 id="onboarding-title" className="mt-4 text-[18px] font-medium tracking-tight">{t("onboard.mcpTitle")}</h1>
      <p className="mt-2 text-[13px] leading-relaxed text-zinc-500">{t("onboard.mcpBody")}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {(["Claude Desktop", "Codex", "Other"] as const).map((name) => (
          <button key={name} type="button" disabled={busy} aria-pressed={Boolean(launch && client === name)}
            onClick={() => void prepare(name)}
            className="rounded-lg border border-zinc-300 px-3 py-1.5 text-[13px] aria-pressed:bg-zinc-200 dark:border-zinc-700 dark:aria-pressed:bg-zinc-800">
            {name === "Other" ? t("onboard.mcpOther") : name}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="mt-2 text-xs">{t("onboard.mcpError")}</p>}
      {snippet && <>
        <p className="mt-4 text-[13px]">{t("onboard.mcpConfig", { file: client === "Codex"
          ? "~/.codex/config.toml" : client === "Claude Desktop" ? "claude_desktop_config.json" : "mcpServers" })}</p>
        <pre ref={codeRef} tabIndex={0} className="mt-2 max-h-44 select-text overflow-auto rounded-lg bg-zinc-100 p-3 text-xs dark:bg-zinc-800">{snippet}</pre>
        <button type="button" className="mt-2 rounded-md px-2 py-1 text-xs underline" onClick={async () => {
          try {
            await navigator.clipboard.writeText(snippet);
            setCopied(true);
          } catch {
            const code = codeRef.current;
            if (code) window.getSelection()?.selectAllChildren(code);
          }
        }}>{t(copied ? "onboard.mcpCopied" : "onboard.mcpCopy")}</button>
      </>}
    </>
  );
}
