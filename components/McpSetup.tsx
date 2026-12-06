"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { useI18n } from "./I18nProvider";

type Client = "Claude Desktop" | "Codex" | "Other";
type Launch = Awaited<ReturnType<NonNullable<Window["floodlightDesktop"]>["getMcpConfig"]>>;

export default function McpSetup() {
  const { t } = useI18n();
  const codeRef = useRef<HTMLPreElement>(null);
  const [client, setClient] = useState<Client>();
  const [opened, setOpened] = useState(false);
  const [launch, setLaunch] = useState<Launch>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);
  async function prepare(selected: Client) {
    setClient(selected);
    setCopied(false);
    setError(false);
    setOpened(false);
    setBusy(true);
    try {
      if (selected === "Other") {
        setLaunch(await window.floodlightDesktop!.getMcpConfig());
      } else {
        await window.floodlightDesktop!.openMcpAgent(selected === "Codex" ? "codex" : "claude");
        setOpened(true);
      }
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const snippet = client === "Other" && launch && JSON.stringify({ floodlight: launch }, null, 2);
  return (
    <>
      <h1 id="onboarding-title" className="mt-4 text-[18px] font-medium tracking-tight">{t("onboard.mcpTitle")}</h1>
      <p className="mt-2 text-[13px] leading-relaxed text-zinc-500">{t("onboard.mcpBody")}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {(["Claude Desktop", "Codex", "Other"] as const).map((name) => (
          <button key={name} type="button" disabled={busy}
            onClick={() => void prepare(name)}
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 px-3 py-1.5 text-[13px] aria-pressed:bg-zinc-200 dark:border-zinc-700 dark:aria-pressed:bg-zinc-800">
            {name !== "Other" && <Image src={name === "Codex" ? "/clients/codex.svg" : "/clients/claude.svg"}
              alt="" width={19} height={19} unoptimized />}
            {name === "Other" ? t("onboard.mcpOther") : name}
          </button>
        ))}
      </div>
      {opened && client && <p role="status" className="mt-3 text-xs">{t("onboard.mcpSend", { client })}</p>}
      {error && <p role="alert" className="mt-2 text-xs">{t("onboard.mcpError")}</p>}
      {snippet && <>
        <p className="mt-4 text-[13px]">{t("onboard.mcpConfig", { file: "mcpServers" })}</p>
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
