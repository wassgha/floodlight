import {
  AUDIO_HOP_SEC,
  AUDIO_RATE,
  AUDIO_WINDOW_SEC,
  DOC_CHUNK_CHARS,
  PDF_FIRST_PAGES,
  PDF_THIN_TEXT,
  VIDEO_CLIP_FRAMES,
  VIDEO_FPS,
  VIDEO_MAX_FRAMES,
} from "./constants";
import type { Embedder } from "./embedder";
import type { FileBytes, FsAdapter } from "./fs-access";
import type { SegmentInput } from "./types";
import type { FileKind } from "../index/types";

export interface ExtractResult {
  segments: SegmentInput[];
  state: "done" | "partial" | "skipped" | "failed";
  detail: string | null;
  info: Record<string, unknown>;
}

const KIND_ORDER: FileKind[] = [
  "screenshot",
  "image",
  "pdf",
  "doc",
  "audio",
  "video",
];

export function indexOrder(kind: FileKind): number {
  const i = KIND_ORDER.indexOf(kind);
  return i < 0 ? 99 : i;
}

async function nameSegment(
  fileName: string,
  path: string,
  embedder: Embedder
): Promise<SegmentInput> {
  const stem = fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
  const body = `${stem} ${fileName} ${path}`;
  let embedding: Float32Array | null = null;
  try {
    embedding = await embedder.embedText(body);
  } catch {
    embedding = null;
  }
  return {
    kind: "name",
    modality: "none",
    loc: null,
    locEnd: null,
    excerpt: fileName,
    body,
    embedding,
  };
}

export async function extractFile(
  adapter: FsAdapter,
  file: { path: string; name: string; kind: FileKind },
  embedder: Embedder,
  options: { continueFrom?: number } = {}
): Promise<ExtractResult> {
  const segments: SegmentInput[] = [await nameSegment(file.name, file.path, embedder)];
  try {
    if (file.kind === "image" || file.kind === "screenshot") {
      const data = await adapter.read(file.path);
      const vec = await embedder.embedImageBytes(data.bytes, file.name);
      if (vec) {
        segments.push({
          kind: "image",
          modality: "image",
          loc: null,
          locEnd: null,
          excerpt: file.name,
          body: null,
          embedding: vec,
        });
      }
      return { segments, state: "done", detail: null, info: { bytes: data.size } };
    }
    if (file.kind === "pdf") {
      return extractPdf(adapter, file, embedder, segments, options.continueFrom);
    }
    if (file.kind === "doc") {
      return extractDoc(adapter, file, embedder, segments);
    }
    if (file.kind === "audio") {
      return extractAudio(adapter, file, embedder, segments);
    }
    if (file.kind === "video") {
      return extractVideo(adapter, file, embedder, segments);
    }
    return { segments, state: "skipped", detail: "kind", info: {} };
  } catch (err) {
    return {
      segments,
      state: "failed",
      detail: err instanceof Error ? err.message : String(err),
      info: {},
    };
  }
}

async function extractPdf(
  adapter: FsAdapter,
  file: { path: string; name: string },
  embedder: Embedder,
  segments: SegmentInput[],
  continueFrom = 0
): Promise<ExtractResult> {
  const data = await adapter.read(file.path);
  const pages = await readPdfPages(data.bytes);
  if (pages.length === 0) {
    return { segments, state: "done", detail: "empty-pdf", info: { pages: 0 } };
  }
  const start = continueFrom;
  const end = Math.min(pages.length, Math.max(start + PDF_FIRST_PAGES, start + 1));
  for (let i = start; i < end; i++) {
    const text = pages[i].trim();
    if (text.length >= PDF_THIN_TEXT) {
      const embedding = await embedder.embedText(text.slice(0, 4000));
      segments.push({
        kind: "page",
        modality: "text",
        loc: i + 1,
        locEnd: i + 1,
        excerpt: text.slice(0, 240),
        body: text.slice(0, 8000),
        embedding,
      });
    } else {
      const embedding = await embedder.embedText(
        `${file.name} page ${i + 1} ${text}`
      );
      segments.push({
        kind: "page_image",
        modality: "image",
        loc: i + 1,
        locEnd: i + 1,
        excerpt: text || `Page ${i + 1}`,
        body: text,
        embedding,
      });
    }
  }
  const partial = end < pages.length;
  return {
    segments,
    state: partial ? "partial" : "done",
    detail: partial ? `read_to=${end}` : null,
    info: { pages: pages.length, read_to: end },
  };
}

async function readPdfPages(bytes: Uint8Array): Promise<string[]> {
  const naive = naivePdfText(bytes);
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({
      data: bytes,
    });
    const doc = await task.promise;
    const pages: string[] = [];
    const n = doc.numPages;
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      pages.push(text);
    }
    await doc.cleanup();
    if (pages.some((p) => p.length > 0)) return pages;
  } catch {
    // Fall through to the uncompressed-stream reader used in tests.
  }
  return naive;
}

function naivePdfText(bytes: Uint8Array): string[] {
  const raw = Buffer.from(bytes).toString("latin1");
  const pages = raw.split(/\/Type\s*\/Page[^s]/);
  if (pages.length <= 1) {
    const strings = [...raw.matchAll(/\((?:\\.|[^\\)]){2,}\)/g)].map((m) =>
      m[0].slice(1, -1).replace(/\\n/g, " ").replace(/\\(.)/g, "$1")
    );
    return strings.length ? [strings.join(" ")] : [];
  }
  return pages.slice(1).map((page) => {
    const strings = [...page.matchAll(/\((?:\\.|[^\\)]){2,}\)/g)].map((m) =>
      m[0].slice(1, -1).replace(/\\n/g, " ").replace(/\\(.)/g, "$1")
    );
    return strings.join(" ");
  });
}

async function extractDoc(
  adapter: FsAdapter,
  file: { path: string; name: string },
  embedder: Embedder,
  segments: SegmentInput[]
): Promise<ExtractResult> {
  const data = await adapter.read(file.path);
  const lower = file.name.toLowerCase();
  let text = "";
  if (lower.endsWith(".docx")) {
    try {
      const mammoth = await import("mammoth");
      const result = await mammoth.extractRawText({ buffer: Buffer.from(data.bytes) });
      text = result.value;
    } catch (err) {
      return {
        segments,
        state: "failed",
        detail: err instanceof Error ? err.message : String(err),
        info: {},
      };
    }
  } else {
    text = Buffer.from(data.bytes).toString("utf8");
    if (text.includes("\u0000")) {
      return { segments, state: "skipped", detail: "binary-doc", info: {} };
    }
  }
  const chunks = chunkText(text, DOC_CHUNK_CHARS);
  for (let i = 0; i < chunks.length; i++) {
    const body = chunks[i];
    segments.push({
      kind: "chunk",
      modality: "text",
      loc: i,
      locEnd: i,
      excerpt: body.slice(0, 240),
      body,
      embedding: await embedder.embedText(body),
    });
  }
  return { segments, state: "done", detail: null, info: { chunks: chunks.length } };
}

function chunkText(text: string, size: number): string[] {
  const cleaned = text.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];
  const chunks: string[] = [];
  for (let i = 0; i < cleaned.length; i += size) {
    chunks.push(cleaned.slice(i, i + size));
  }
  return chunks;
}

async function extractAudio(
  adapter: FsAdapter,
  file: { path: string; name: string },
  embedder: Embedder,
  segments: SegmentInput[]
): Promise<ExtractResult> {
  const data = await adapter.read(file.path);
  const decoded = decodeWav(data.bytes) ?? (await decodeViaFfmpeg(file.path));
  if (!decoded) {
    return { segments, state: "done", detail: "no-decoder", info: {} };
  }
  const windows = sliceAudio(decoded.samples, decoded.sampleRate);
  let kept = 0;
  for (const win of windows) {
    if (isSilent(win.samples)) continue;
    const embedding = await embedder.embedAudio(win.samples, decoded.sampleRate);
    segments.push({
      kind: "audio",
      modality: "audio",
      loc: win.start,
      locEnd: win.end,
      excerpt: file.name,
      body: null,
      embedding,
    });
    kept += 1;
  }
  return { segments, state: "done", detail: null, info: { windows: kept } };
}

async function extractVideo(
  adapter: FsAdapter,
  file: { path: string; name: string },
  embedder: Embedder,
  segments: SegmentInput[]
): Promise<ExtractResult> {
  const clips = await extractVideoClips(file.path);
  let clipCount = 0;
  for (const clip of clips) {
    const embedding = await embedder.embedVideoFrames(clip.frames);
    segments.push({
      kind: "clip",
      modality: "video",
      loc: clip.start,
      locEnd: clip.end,
      excerpt: file.name,
      body: null,
      embedding,
    });
    clipCount += 1;
  }
  const audioPath = file.path;
  const decoded = await decodeViaFfmpeg(audioPath);
  let audioWindows = 0;
  if (decoded) {
    for (const win of sliceAudio(decoded.samples, decoded.sampleRate)) {
      if (isSilent(win.samples)) continue;
      segments.push({
        kind: "audio",
        modality: "audio",
        loc: win.start,
        locEnd: win.end,
        excerpt: file.name,
        body: null,
        embedding: await embedder.embedAudio(win.samples, decoded.sampleRate),
      });
      audioWindows += 1;
    }
  }
  const detail =
    clipCount === 0 && audioWindows === 0 ? "no-decoder" : null;
  return {
    segments,
    state: "done",
    detail,
    info: { clips: clipCount, audioWindows },
  };
}

interface AudioWindow {
  start: number;
  end: number;
  samples: Float32Array;
}

function sliceAudio(samples: Float32Array, rate: number): AudioWindow[] {
  const window = Math.max(1, Math.round(AUDIO_WINDOW_SEC * rate));
  const hop = Math.max(1, Math.round(AUDIO_HOP_SEC * rate));
  const out: AudioWindow[] = [];
  for (let i = 0; i < samples.length; i += hop) {
    const slice = samples.subarray(i, Math.min(samples.length, i + window));
    if (slice.length < rate * 0.4) break;
    out.push({
      start: i / rate,
      end: (i + slice.length) / rate,
      samples: slice,
    });
    if (i + window >= samples.length) break;
  }
  return out;
}

function isSilent(samples: Float32Array): boolean {
  let acc = 0;
  const n = Math.min(samples.length, 8000);
  for (let i = 0; i < n; i++) acc += samples[i] * samples[i];
  return Math.sqrt(acc / n) < 0.008;
}

export function decodeWav(
  bytes: Uint8Array
): { samples: Float32Array; sampleRate: number } | null {
  if (bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag !== "RIFF") return null;
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (wave !== "WAVE") return null;
  let offset = 12;
  let sampleRate = 0;
  let channels = 1;
  let bits = 16;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt ") {
      channels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bits = view.getUint16(offset + 22, true);
    } else if (id === "data") {
      dataOffset = offset + 8;
      dataSize = size;
      break;
    }
    offset += 8 + size;
  }
  if (dataOffset < 0 || sampleRate <= 0) return null;
  const pcm = bytes.subarray(dataOffset, dataOffset + dataSize);
  let mono: Float32Array;
  if (bits === 16) {
    const count = Math.floor(pcm.length / 2 / channels);
    mono = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      let acc = 0;
      for (let c = 0; c < channels; c++) {
        const s = view.getInt16(dataOffset + (i * channels + c) * 2, true);
        acc += s / 32768;
      }
      mono[i] = acc / channels;
    }
  } else if (bits === 8) {
    const count = Math.floor(pcm.length / channels);
    mono = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      let acc = 0;
      for (let c = 0; c < channels; c++) {
        acc += (pcm[i * channels + c] - 128) / 128;
      }
      mono[i] = acc / channels;
    }
  } else {
    return null;
  }
  if (sampleRate !== AUDIO_RATE) {
    mono = resampleLinear(mono, sampleRate, AUDIO_RATE);
    sampleRate = AUDIO_RATE;
  }
  return { samples: mono, sampleRate };
}

function resampleLinear(
  input: Float32Array,
  from: number,
  to: number
): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const n = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const src = i * ratio;
    const lo = Math.floor(src);
    const hi = Math.min(input.length - 1, lo + 1);
    const t = src - lo;
    out[i] = input[lo] * (1 - t) + input[hi] * t;
  }
  return out;
}

interface VideoClip {
  start: number;
  end: number;
  frames: Uint8Array[];
}

async function extractVideoClips(filePath: string): Promise<VideoClip[]> {
  const ffmpeg = await findFfmpeg();
  if (!ffmpeg) return [];
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "floodlight-vid-"));
  try {
    const pattern = path.join(dir, "%06d.png");
    const ok = await runCommand(ffmpeg, [
      "-y",
      "-i",
      filePath,
      "-vf",
      `fps=${VIDEO_FPS},scale=256:-1`,
      "-frames:v",
      String(VIDEO_MAX_FRAMES),
      pattern,
    ]);
    if (!ok) return [];
    const names = (await fs.readdir(dir))
      .filter((n) => n.endsWith(".png"))
      .sort();
    const frames: Array<{ t: number; bytes: Uint8Array; hash: number }> = [];
    for (let i = 0; i < names.length; i++) {
      const bytes = new Uint8Array(await fs.readFile(path.join(dir, names[i])));
      frames.push({ t: i / VIDEO_FPS, bytes, hash: avgHash64(bytes) });
    }
    const clips: VideoClip[] = [];
    let lastKept = -1;
    for (let i = 0; i < frames.length; i += VIDEO_CLIP_FRAMES) {
      const window = frames.slice(i, i + VIDEO_CLIP_FRAMES);
      if (window.length < 4) break;
      const hash = window[0].hash;
      if (lastKept >= 0 && hamming64(hash, lastKept) <= 6) continue;
      lastKept = hash;
      clips.push({
        start: window[0].t,
        end: window[window.length - 1].t,
        frames: window.map((f) => f.bytes),
      });
    }
    return clips;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function decodeViaFfmpeg(
  filePath: string
): Promise<{ samples: Float32Array; sampleRate: number } | null> {
  const ffmpeg = await findFfmpeg();
  if (!ffmpeg) return null;
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "floodlight-aud-"));
  const out = path.join(dir, "a.wav");
  try {
    const ok = await runCommand(ffmpeg, [
      "-y",
      "-i",
      filePath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      String(AUDIO_RATE),
      "-t",
      "600",
      out,
    ]);
    if (!ok) return null;
    const bytes = new Uint8Array(await fs.readFile(out));
    return decodeWav(bytes);
  } catch {
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

let ffmpegPath: string | null | undefined;

async function findFfmpeg(): Promise<string | null> {
  if (ffmpegPath !== undefined) return ffmpegPath;
  try {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const exec = promisify(execFile);
    await exec("ffmpeg", ["-version"], { timeout: 4000 });
    ffmpegPath = "ffmpeg";
  } catch {
    ffmpegPath = null;
  }
  return ffmpegPath;
}

async function runCommand(cmd: string, args: string[]): Promise<boolean> {
  try {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const exec = promisify(execFile);
    await exec(cmd, args, { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
    return true;
  } catch {
    return false;
  }
}

/** Cheap 8×8 average-hash over PNG/JPEG bytes (not decoded pixels). */
export function avgHash64(bytes: Uint8Array): number {
  const step = Math.max(1, Math.floor(bytes.length / 64));
  const samples = new Array<number>(64);
  let sum = 0;
  for (let i = 0; i < 64; i++) {
    const v = bytes[Math.min(bytes.length - 1, i * step)];
    samples[i] = v;
    sum += v;
  }
  const avg = sum / 64;
  let hash = 0;
  for (let i = 0; i < 64; i++) {
    if (samples[i] >= avg) hash |= 1 << (i % 32);
  }
  return hash >>> 0;
}

export function hamming64(a: number, b: number): number {
  let x = (a ^ b) >>> 0;
  let n = 0;
  while (x) {
    n += x & 1;
    x >>>= 1;
  }
  return n;
}

/** Unused adapter read keeps the signature available for image batching. */
export async function readAhead(
  adapter: FsAdapter,
  path: string
): Promise<FileBytes> {
  return adapter.read(path);
}
