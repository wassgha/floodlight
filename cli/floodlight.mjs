#!/usr/bin/env node
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const dir = dirname(fileURLToPath(import.meta.url));
const script = join(dir, "floodlight.ts");
const tsx = join(dir, "..", "node_modules", "tsx", "dist", "cli.mjs");
const child = spawn(process.execPath, [tsx, script, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: process.env,
});
child.on("exit", (code) => process.exit(code ?? 1));
