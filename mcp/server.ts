import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { EngineHost } from "../lib/engine/host";
import { indexDir } from "../lib/engine/paths";

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

export async function startMcpServer(host?: EngineHost): Promise<McpServer> {
  const engine = host ?? new EngineHost({ mode: "fs", dataDir: indexDir() });
  await engine.open();
  const server = createMcpServer(engine);
  if (!host) await server.connect(new StdioServerTransport());
  return server;
}

export function createMcpServer(engine: Pick<EngineHost, "search" | "status" | "addDrive" | "listDrives" | "removeDrive">): McpServer {
  const server = new McpServer({
    name: "floodlight",
    version: "0.1.0",
  });

  server.registerTool(
    "search",
    {
      inputSchema: { query: z.string(), kind: z.enum(["screenshot", "image", "pdf", "doc", "audio", "video"]).optional(), limit: z.number().int().positive().optional() },
      description:
        "Search the on-device Floodlight index. Arguments: query (string), kind (optional screenshot|image|pdf|doc|audio|video), limit (optional number). Returns path, kind, loc, excerpt, and score — never file bytes.",
    },
    async ({ query, kind, limit = 20 }) => {
      const hits = await engine.search({ query, kind, limit });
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
      inputSchema: { path: z.string().min(1), label: z.string().optional() },
      description: "Add a local folder as an indexed drive. Arguments: path (string), label (optional).",
    },
    async ({ path, label }) => {
      const drive = await engine.addDrive(path, { label });
      return textResult(JSON.stringify({ id: drive.id, path: drive.path, label: drive.label }));
    }
  );

  server.registerTool(
    "remove_mount",
    {
      inputSchema: { id: z.number().int().positive().optional(), path: z.string().min(1).optional() },
      description: "Remove a drive from the index. Arguments: id (number) or path (string).",
    },
    async ({ id, path }) => {
      if (id != null) {
        await engine.removeDrive(id);
        return textResult(JSON.stringify({ removed: id }));
      }
      const drives = await engine.listDrives();
      const match = drives.find((d) => d.path === path);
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

  return server;
}
