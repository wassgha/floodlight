import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { EngineHost } from "../lib/engine/host";
import { MockEmbedder } from "../lib/engine/embedder";
import { createNodeAdapter } from "../lib/engine/fs-access";
import { run } from "../cli/floodlight";

process.env.FLOODLIGHT_EMBED = "0";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

const data = join(tmpdir(), `floodlight-cli-${Date.now()}`);
const files = join(data, "files");
mkdirSync(join(files, "docs"), { recursive: true });
writeFileSync(join(files, "docs", "notes.md"), "Quarterly invoice draft 42");
writeFileSync(join(files, "cat-photo.txt"), "a photo of a cat sitting on a windowsill");
process.env.FLOODLIGHT_DATA_DIR = data;

async function main() {
  const host = new EngineHost({
    mode: "memory",
    embedder: new MockEmbedder(),
    adapter: await createNodeAdapter(),
  });
  await host.open();
  await host.addDrive(files, { label: "Files" });
  await host.index();
  const hits = await host.search({ query: "invoice", limit: 10 });
  assert(hits.some((h) => h.path.includes("notes")), "cli-equivalent search");
  const json = JSON.stringify(
    hits.map((h) => ({ path: h.path, kind: h.kind, loc: h.loc, excerpt: h.excerpt, score: h.score }))
  );
  assert(json.includes("notes.md"), "json payload");
  await host.close();

  const prev = process.stdout.write.bind(process.stdout);
  const errPrev = process.stderr.write.bind(process.stderr);
  let out = "";
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    const code = await run(["help"]);
    assert(code === 0, "help exit");
    assert(out.includes("floodlight search"), "help text");
  } finally {
    process.stdout.write = prev;
    process.stderr.write = errPrev;
  }

  rmSync(data, { recursive: true, force: true });
  console.log("cli tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
