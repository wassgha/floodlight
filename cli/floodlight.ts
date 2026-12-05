#!/usr/bin/env node
/**
 * floodlight — same on-disk index as the desktop app.
 *
 *   floodlight drive add|list|rm <path>
 *   floodlight index [--watch]
 *   floodlight search "<query>" [--json] [--kind] [--limit]
 *   floodlight status
 *   floodlight mcp
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EngineHost } from "../lib/engine/host";
import { indexDir } from "../lib/engine/paths";
import type { FileKind } from "../lib/index/types";

function help(): string {
  return `Floodlight — local visual file search

Usage:
  floodlight drive add <path>     Add a folder to the index
  floodlight drive list           List indexed drives
  floodlight drive rm <path|id>   Remove a drive
  floodlight index [--watch]      Index (or resume) all enabled drives
  floodlight search <query>       Search the index
      --json                      Machine-readable results
      --kind <kind>               screenshot|image|pdf|doc|audio|video
      --limit <n>                 Max results (default 20)
  floodlight status               Model download and per-drive progress
  floodlight mcp                  stdio MCP server

Environment:
  FLOODLIGHT_DATA_DIR   Override the app-data root
  FLOODLIGHT_EMBED=0    Skip the Hub fetch; use local name embeddings
`;
}

export async function run(argv: string[]): Promise<number> {
  const args = argv.filter((a) => a !== "--");
  const cmd = args[0];
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    process.stdout.write(help());
    return 0;
  }
  if (cmd === "mcp") {
    const { startMcpServer } = await import("../mcp/server");
    await startMcpServer();
    return 0;
  }

  const host = new EngineHost({ mode: "fs", dataDir: indexDir() });
  await host.open();

  try {
    if (cmd === "drive" || cmd === "mount") {
      return await runDrive(host, args.slice(1));
    }
    if (cmd === "index") {
      const watch = args.includes("--watch");
      process.stdout.write("Indexing…\n");
      host.onEvent((event) => {
        if (event.phase === "model") {
          process.stderr.write(`\rModel ${event.percent}% ${event.file ?? ""}   `);
        }
        if (event.phase === "index") {
          const eta = event.etaSec != null ? ` eta ${event.etaSec}s` : "";
          process.stderr.write(
            `\r${event.label}: ${event.done}/${event.total}${eta} ${event.fileName ?? ""}   `
          );
        }
      });
      await host.index();
      process.stderr.write("\n");
      const status = await host.status();
      process.stdout.write(
        `Indexed ${status.filesIndexed} files (${status.filesPending} pending).\n`
      );
      if (watch) {
        process.stdout.write("Watching for changes is not in this release. Exiting.\n");
      }
      return 0;
    }
    if (cmd === "search") {
      return await runSearch(host, args.slice(1));
    }
    if (cmd === "status") {
      const status = await host.status();
      if (args.includes("--json")) {
        process.stdout.write(JSON.stringify(status, null, 2) + "\n");
        return 0;
      }
      process.stdout.write(
        `Model: ${status.model.status} ${status.model.percent}%${status.model.file ? ` ${status.model.file}` : ""}\n`
      );
      process.stdout.write(
        `Files: ${status.filesIndexed} indexed, ${status.filesPending} pending${status.paused ? " (paused)" : ""}\n`
      );
      for (const d of status.drives) {
        const pct = d.total > 0 ? Math.round((d.done / d.total) * 100) : 0;
        process.stdout.write(
          `  ${d.label}: ${d.done}/${d.total} (${pct}%) ${d.path}\n`
        );
      }
      if (status.drives.length === 0) {
        process.stdout.write("  No drives yet. Try: floodlight drive add ~/Pictures\n");
      }
      return 0;
    }
    process.stderr.write(`Unknown command: ${cmd}\n\n${help()}`);
    return 1;
  } finally {
    await host.close();
  }
}

async function runDrive(host: EngineHost, args: string[]): Promise<number> {
  const sub = args[0];
  if (sub === "list" || !sub) {
    const drives = await host.listDrives();
    if (drives.length === 0) {
      process.stdout.write("No drives.\n");
      return 0;
    }
    for (const d of drives) {
      process.stdout.write(
        `${d.id}\t${d.enabled ? "on" : "off"}\t${d.label}\t${d.path}\n`
      );
    }
    return 0;
  }
  if (sub === "add") {
    const raw = args[1];
    if (!raw) {
      process.stderr.write("Usage: floodlight drive add <path>\n");
      return 1;
    }
    const path = resolve(raw);
    const drive = await host.addDrive(path);
    process.stdout.write(`Added drive ${drive.id}: ${drive.path}\n`);
    return 0;
  }
  if (sub === "rm" || sub === "remove") {
    const raw = args[1];
    if (!raw) {
      process.stderr.write("Usage: floodlight drive rm <path|id>\n");
      return 1;
    }
    const drives = await host.listDrives();
    const match = drives.find(
      (d) => d.path === resolve(raw) || String(d.id) === raw || d.path === raw
    );
    if (!match) {
      process.stderr.write(`No drive matching ${raw}\n`);
      return 1;
    }
    await host.removeDrive(match.id);
    process.stdout.write(`Removed ${match.path}\n`);
    return 0;
  }
  process.stderr.write("Usage: floodlight drive add|list|rm\n");
  return 1;
}

const KINDS = new Set(["screenshot", "image", "pdf", "doc", "audio", "video"]);

async function runSearch(host: EngineHost, args: string[]): Promise<number> {
  const json = args.includes("--json");
  const kindFlag = flagValue(args, "--kind");
  const limitFlag = flagValue(args, "--limit");
  const query = args.filter((a) => !a.startsWith("--") && a !== kindFlag && a !== limitFlag).join(" ").trim();
  if (!query) {
    process.stderr.write("Usage: floodlight search <query>\n");
    return 1;
  }
  const kind = kindFlag && KINDS.has(kindFlag) ? (kindFlag as FileKind) : null;
  const limit = limitFlag ? Number(limitFlag) : 20;
  const hits = await host.search({ query, kind, limit });
  if (json) {
    process.stdout.write(
      JSON.stringify(
        hits.map((h) => ({
          path: h.path,
          kind: h.kind,
          loc: h.loc,
          locEnd: h.locEnd,
          excerpt: h.excerpt,
          score: h.score,
        })),
        null,
        2
      ) + "\n"
    );
    return 0;
  }
  if (hits.length === 0) {
    process.stdout.write("No results.\n");
    return 0;
  }
  for (const h of hits) {
    const loc = h.loc != null ? ` @${h.loc}` : "";
    process.stdout.write(`${h.score.toFixed(2)}\t${h.kind}\t${h.path}${loc}\n`);
  }
  return 0;
}

function flagValue(args: string[], name: string): string | null {
  const i = args.indexOf(name);
  if (i >= 0 && args[i + 1]) return args[i + 1];
  const pref = args.find((a) => a.startsWith(name + "="));
  return pref ? pref.slice(name.length + 1) : null;
}

const isMain =
  typeof process.argv[1] === "string" &&
  (process.argv[1].endsWith("floodlight.ts") ||
    process.argv[1].endsWith("floodlight.js") ||
    process.argv[1].endsWith("floodlight.mjs"));

if (isMain && import.meta.url === pathToFileURL(process.argv[1]!).href) {
  run(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
