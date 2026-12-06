import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdtemp, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpServer } from "../mcp/server";
import type { EngineHost } from "../lib/engine/host";

// Each stdio client connects to the running host, which owns the database.
// The Unix socket lives in a mode-0700 directory; Windows uses an unguessable pipe name.
export async function listenForMcp(engine: EngineHost, discoveryFile: string) {
  const endpoint = process.platform === "win32"
    ? `\\\\.\\pipe\\floodlight-${randomUUID()}`
    : join(await mkdtemp("/tmp/floodlight-mcp-"), "socket");
  const token = randomUUID();
  const listener = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    // Wait for the fixed-size credential before attaching the protocol parser.
    function authenticate() {
      const supplied = socket.read(token.length) as Buffer | null;
      if (!supplied) return;
      socket.off("readable", authenticate);
      if (supplied.toString() !== token) {
        socket.destroy();
        return;
      }
      socket.setTimeout(0);
      const server = createMcpServer(engine);
      socket.once("close", () => void server.close());
      void server.connect(new StdioServerTransport(socket, socket))
        .then(() => socket.write("1")).catch(() => socket.destroy());
    }
    socket.on("readable", authenticate);
  });
  if (process.platform !== "win32") {
    process.once("exit", () => rmSync(dirname(endpoint), { recursive: true, force: true }));
  }
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(endpoint, resolve);
  });
  const temporary = discoveryFile + "." + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify({ endpoint, token }), { mode: 0o600 });
    await rename(temporary, discoveryFile);
  } catch (error) {
    listener.close();
    throw error;
  }
}
