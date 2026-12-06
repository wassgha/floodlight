// electron-builder beforePack hook. Ship a stock Node binary for the ONNX worker.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { access, chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Arch } from "builder-util";

const VERSION = "22.23.5";
const CHECKSUMS = {
  "darwin-arm64": "43ZNb8uOK/8aflXvpMVjTFyzxfc37HEScgO344CrTq1NSeqDvPYt3HgVOkXQtZP3G48VPjtId4rrMEQvecmwgw==",
  "darwin-x64": "7Tw8t+QhcMFB6O0SuaKnTI5JJDEa2ALX3ZRUYB/nPEhq9YeEliJO9YHWNLAKhK7OCnwARTTUJsTEtR23cknZ4g==",
  "linux-arm64": "e1LOUGKVruPGuLVutn8+Cgm5pI1APm4Kvh+zbb/qe/ZpD9s+TQby5iUgZOWmPpbSKpj0Td8DP1N0NEnXasHizg==",
  "linux-x64": "3jhC+wcoWxKZxcRqF2sUSl0c9HEXFnur/nuIPx6O6CWKV0jOUWQm7Htw5SuXqqlMCEhi0cJqybFPEb5hhcBiMw==",
  "win-arm64": "l8fbj6oYsH5k+38zW6dShhcINN5MZffKh7GeGa6/VlIWVmA8vjFJK5y93xXWVkWheLOFEl0PEv4ekkqTu+7g0g==",
  "win-x64": "vdFjj/QZmkV7mXr9/RI/caZIjSrx392FwPQE97B6NU7EIAHSZbHVZkbTk++SrUNKi/JUhZXzNVJESHy1PakVfQ==",
};

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Could not download ${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function stageSharp(projectDir, output, temp, target) {
  const lock = JSON.parse(await readFile(join(projectDir, "package-lock.json"), "utf8"));
  const transformers = "node_modules/@huggingface/transformers/node_modules/";
  const packages = [`@img/sharp-${target}`, `@img/sharp-libvips-${target}`];
  for (const name of packages) {
    const entry = lock.packages[transformers + name] ?? lock.packages[`node_modules/${name}`];
    // Windows Sharp packages contain their own libvips binaries.
    if (!entry && name.includes("libvips") && target.startsWith("win32-")) continue;
    if (!entry?.resolved || !entry.integrity) throw new Error(`Missing locked dependency ${name}`);
    const archive = await download(entry.resolved);
    const integrity = "sha512-" + createHash("sha512").update(archive).digest("base64");
    if (integrity !== entry.integrity) throw new Error(`Unexpected integrity for ${name}`);
    const archivePath = join(temp, "sharp.tgz");
    const destination = join(output, "node_modules", name);
    await mkdir(destination, { recursive: true });
    await writeFile(archivePath, archive);
    execFileSync("tar", ["-xf", archivePath, "--strip-components", "1", "-C", destination]);
  }
}

export default async function packageNode({ appOutDir, arch, packager }) {
  const os = packager.platform.buildConfigurationKey;
  const platform = os === "mac" ? "darwin" : os;
  const architecture = Arch[arch];
  const target = `${platform}-${architecture}`;
  const checksum = CHECKSUMS[target];
  if (!checksum) throw new Error(`No index worker runtime for ${target} (${appOutDir})`);

  const windows = platform === "win";
  const name = target === "darwin-arm64" ? "node-bin-darwin-arm64" : `node-${target}`;
  const filename = `${name}-${VERSION}.tgz`;
  const temp = await mkdtemp(join(tmpdir(), "floodlight-node-"));
  try {
    const archive = await download(`https://registry.npmjs.org/${name}/-/${filename}`);
    if (createHash("sha512").update(archive).digest("base64") !== checksum) {
      throw new Error(`Unexpected checksum for ${filename}`);
    }
    const archivePath = join(temp, filename);
    await writeFile(archivePath, archive);
    execFileSync("tar", ["-xf", archivePath, "-C", temp]);
    const executable = windows ? "node.exe" : "node";
    const packageRoot = join(temp, "package");
    const binPath = join(packageRoot, "bin", executable);
    const binary = await access(binPath).then(() => binPath, () => join(packageRoot, executable));
    const output = join(packager.projectDir, "build", ".node-runtime", os, architecture);
    await mkdir(output, { recursive: true });
    await copyFile(binary, join(output, executable));
    const license = await readFile(join(packageRoot, "LICENSE")).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return download(`https://raw.githubusercontent.com/nodejs/node/v${VERSION}/LICENSE`);
    });
    await writeFile(join(output, "LICENSE"), license);
    if (!windows) await chmod(join(output, executable), 0o755);
    // Electron Builder may package multiple architectures from one npm install.
    const sharpPlatform = windows ? "win32" : platform;
    if (sharpPlatform !== process.platform || architecture !== process.arch) {
      await stageSharp(packager.projectDir, output, temp, `${sharpPlatform}-${architecture}`);
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
};
