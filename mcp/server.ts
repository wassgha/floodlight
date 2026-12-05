import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { EngineHost } from "../lib/engine/host";
import { indexDir } from "../lib/engine/paths";

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function asRecord(args: unknown): Record<string, unknown> {
  if (args && typeof args === "object") return args as Record<string, unknown>;
  return {};
}

export async function startMcpServer(host?: EngineHost): Promise<McpServer> {
  const engine = host ?? new EngineHost({ mode: "fs", dataDir: indexDir() });
  await engine.open();

  const server = new McpServer({
    name: "floodlight",
    version: "0.1.0",
  });

  server.registerTool(
    "search",
    {
      description:
        "Search the on-device Floodlight index. Arguments: query (string), kind (optional screenshot|image|pdf|doc|audio|video), limit (optional number). Returns path, kind, loc, excerpt, and score — never file bytes.",
    },
    async (args) => {
      const a = asRecord(args);
      const hits = await engine.search({
        query: String(a.query ?? ""),
        kind: typeof a.kind === "string" ? (a.kind as never) : null,
        limit: typeof a.limit === "number" ? a.limit : 20,
      });
      return textResult(
        JSON.stringify(
          hits.map((h) => ({
            path: h.path,
            kind: h.kind,
            loc: h.loc,
            locEnd: h.locEnd,
            excerpt: h.excerpt,
            score: h.score,
          }))
        )
      );
    }
  );

  server.registerTool(
    "list_mounts",
    {
      description: "List folders Floodlight is indexing (drives).",
    },
    async () => {
      const drives = await engine.listDrives();
      return textResult(
        JSON.stringify(
          drives.map((d) => ({
            id: d.id,
            path: d.path,
            label: d.label,
            enabled: d.enabled,
            special: d.special,
          }))
        )
      );
    }
  );

  server.registerTool(
    "add_mount",
    {
      description: "Add a local folder as an indexed drive. Arguments: path (string), label (optional).",
    },
    async (args) => {
      const a = asRecord(args);
      const drive = await engine.addDrive(String(a.path ?? ""), {
        label: typeof a.label === "string" ? a.label : undefined,
      });
      return textResult(JSON.stringify({ id: drive.id, path: drive.path, label: drive.label }));
    }
  );

  server.registerTool(
    "remove_mount",
    {
      description: "Remove a drive from the index. Arguments: id (number) or path (string).",
    },
    async (args) => {
      const a = asRecord(args);
      if (typeof a.id === "number") {
        await engine.removeDrive(a.id);
        return textResult(JSON.stringify({ removed: a.id }));
      }
      const drives = await engine.listDrives();
      const match = drives.find((d) => d.path === a.path);
      if (!match) return textResult(JSON.stringify({ error: "not found" }));
      await engine.removeDrive(match.id);
      return textResult(JSON.stringify({ removed: match.id }));
    }
  );

  server.registerTool(
    "status",
    {
      description: "Model download percent and per-drive index progress.",
    },
    async () => {
      const status = await engine.status();
      return textResult(
        JSON.stringify({
          model: status.model,
          filesIndexed: status.filesIndexed,
          filesPending: status.filesPending,
          paused: status.paused,
          drives: status.drives.map((d) => ({
            id: d.driveId,
            label: d.label,
            path: d.path,
            done: d.done,
            total: d.total,
            etaSec: d.etaSec,
            state: d.state,
          })),
        })
      );
    }
  );

  if (!host) {
    const transport = new StdioServerTransport();
    await server.connect(transport);
  }
  return server;
}
