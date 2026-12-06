import { indexedDbAvailable } from "../storage/idb-available";
import { MODEL_DTYPE, MODEL_ID, VECTOR_DIMS } from "./constants";
import type { ModelProgress } from "./types";

export { VECTOR_DIMS } from "./constants";

export interface Embedder {
  readonly ready: boolean;
  readonly mock: boolean;
  /** True only when a vision encoder produced the image vectors. */
  readonly visual: boolean;
  load(onProgress?: (event: ModelProgress) => void): Promise<void>;
  embedQuery(text: string): Promise<Float32Array>;
  embedText(text: string): Promise<Float32Array>;
  embedImageBytes(bytes: Uint8Array, hint?: string): Promise<Float32Array | null>;
  embedAudio(samples: Float32Array, sampleRate: number): Promise<Float32Array | null>;
  embedVideoFrames(frames: Uint8Array[]): Promise<Float32Array | null>;
}

/** EmbeddingGemma retrieval prefixes. Queries and documents must not share one. */
export function queryPrompt(text: string): string {
  return `task: search result | query: ${text}`;
}

export function documentPrompt(text: string, title = "none"): string {
  return `title: ${title} | text: ${text}`;
}

function l2normalize(vec: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < vec.length; i++) sum += vec[i] * vec[i];
  const n = Math.sqrt(sum) || 1;
  for (let i = 0; i < vec.length; i++) vec[i] /= n;
  return vec;
}

function mixToken(vec: Float32Array, token: string, weight = 1): void {
  let h = 2166136261;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const dim = (h >>> 0) % VECTOR_DIMS;
  vec[dim] += weight;
  vec[(dim + 17) % VECTOR_DIMS] += weight * 0.5;
  vec[(dim + 41) % VECTOR_DIMS] += weight * 0.25;
}

/** Deterministic 768-d embedding used in tests and before the model lands. */
export function mockEmbed(text: string): Float32Array {
  const vec = new Float32Array(VECTOR_DIMS);
  const normalized = text.normalize("NFKD").toLowerCase();
  const tokens = normalized.split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 0);
  for (const tok of tokens) mixToken(vec, tok, 1);
  mixToken(vec, normalized.slice(0, 64), 0.15);
  if (tokens.length === 0) mixToken(vec, "empty", 1);
  return l2normalize(vec);
}

export function mockEmbedBytes(bytes: Uint8Array, hint = ""): Float32Array {
  const vec = mockEmbed(hint);
  let h = 2166136261;
  const n = Math.min(bytes.length, 4096);
  for (let i = 0; i < n; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  vec[(h >>> 0) % VECTOR_DIMS] += 0.05;
  return l2normalize(vec);
}

export class MockEmbedder implements Embedder {
  ready = true;
  mock = true;
  visual = false;
  async load(onProgress?: (event: ModelProgress) => void): Promise<void> {
    onProgress?.({
      phase: "model",
      percent: 100,
      file: null,
      status: "ready",
      visual: false,
    });
  }
  async embedQuery(text: string): Promise<Float32Array> {
    return mockEmbed(queryPrompt(text));
  }
  async embedText(text: string): Promise<Float32Array> {
    return mockEmbed(documentPrompt(text));
  }
  async embedImageBytes(bytes: Uint8Array, hint?: string): Promise<Float32Array> {
    return mockEmbedBytes(bytes, hint ?? "image");
  }
  async embedAudio(samples: Float32Array): Promise<Float32Array> {
    const bytes = new Uint8Array(Math.min(samples.length, 2048));
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.abs(samples[i] * 127) & 0xff;
    }
    return mockEmbedBytes(bytes, "audio");
  }
  async embedVideoFrames(frames: Uint8Array[]): Promise<Float32Array | null> {
    if (frames.length === 0) return null;
    return mockEmbedBytes(frames[0], "video");
  }
}

type ProgressFn = (event: ModelProgress) => void;

function shouldUseMockEmbedder(): boolean {
  if (typeof process !== "undefined" && process.env) {
    const flag =
      process.env.FLOODLIGHT_EMBED ?? process.env.NEXT_PUBLIC_FLOODLIGHT_EMBED;
    if (flag === "0" || flag === "mock") return true;
    if (flag === "1" || flag === "real") return false;
    if (process.env.NODE_ENV === "test") return true;
    if (process.env.CI === "true") return true;
  }
  return false;
}

/**
 * EmbeddingGemma 2 via transformers.js + weightlift.
 * Falls back to the mock embedder if the Hub fetch is skipped or fails.
 */
export class GemmaEmbedder implements Embedder {
  ready = false;
  mock = false;
  visual = false;
  private inner: Embedder = new MockEmbedder();
  private loading: Promise<void> | null = null;
  private textModel: unknown = null;

  async load(onProgress?: ProgressFn): Promise<void> {
    if (this.ready) return;
    if (this.loading) return this.loading;
    this.loading = this.loadInner(onProgress);
    try {
      await this.loading;
    } finally {
      this.loading = null;
    }
  }

  private async loadInner(onProgress?: ProgressFn): Promise<void> {
    if (shouldUseMockEmbedder()) {
      this.inner = new MockEmbedder();
      this.mock = true;
      this.visual = false;
      this.ready = true;
      await this.inner.load(onProgress);
      return;
    }
    let report = true;
    try {
      await configureTransformersEnv();
      const { ModelManager } = await import("weightlift");
      const { transformersModel } = await import("weightlift/transformers");
      const { pipeline } = await import("@huggingface/transformers");
      const nodeLike = typeof process !== "undefined" && !!process.versions?.node;
      // Node's transformers build has no "wasm" device (cpu / coreml / webgpu
      // only). Forcing wasm is what froze the Hub download at ~4% and then
      // fell back to name embeddings.
      const nodeDevice = "cpu" as const;
      const models = new ModelManager({
        models: {
          gemma: transformersModel({
            pipeline,
            task: "feature-extraction",
            modelId: MODEL_ID,
            dtype: {
              webgpu: MODEL_DTYPE,
              wasm: MODEL_DTYPE,
              cpu: MODEL_DTYPE,
              coreml: MODEL_DTYPE,
            } as { webgpu?: unknown; wasm?: unknown; cpu?: unknown; coreml?: unknown },
            ...(nodeLike
              ? {
                  webgpuFallback: false,
                  devicePolicy: {
                    forceWasm: true,
                    pickDevice: async () => nodeDevice as unknown as "wasm",
                    preferWasm() {},
                  },
                }
              : {}),
          }),
        },
      });
      let lastLog = -1;
      let peakPercent = 0;
      models.subscribe((snap) => {
        if (!report) return;
        const rec = snap.models.gemma;
        if (!rec) return;
        const files = rec.files ?? {};
        const loaded = rec.loadedBytes ?? 0;
        const total = rec.totalBytes ?? 0;
        let file: string | null = null;
        let downloading = false;
        let unknownTotal = rec.indeterminate === true || rec.percent == null;
        for (const [name, f] of Object.entries(files)) {
          if (f.status === "downloading") {
            file = name;
            downloading = true;
            if (f.total == null || f.total <= 0) unknownTotal = true;
          }
        }
        const rawPercent =
          rec.status === "ready"
            ? 100
            : rec.percent != null
              ? Math.round(rec.percent * 100)
              : total > 0
                ? Math.round((loaded / total) * 100)
                : peakPercent;
        // Weightlift resets percent when the next shard is discovered; keep
        // the bar monotonic so the sidebar does not bounce 96% → 0% → 96%.
        if (rec.status === "ready") peakPercent = 100;
        else peakPercent = Math.max(peakPercent, Math.min(99, rawPercent));
        const percent = rec.status === "ready" ? 100 : peakPercent;
        const compiling = rec.status === "loading" && !downloading && percent >= 90;
        const bucket = Math.floor(percent / 5);
        if (rec.status === "error" || bucket !== lastLog) {
          lastLog = bucket;
          console.log("[floodlight] model", {
            percent,
            file,
            status: rec.status,
            loaded,
            total,
            indeterminate: unknownTotal && !compiling,
          });
        }
        onProgress?.({
          phase: "model",
          percent,
          file: compiling ? null : file,
          status:
            rec.status === "ready"
              ? "ready"
              : rec.status === "error"
                ? "error"
                : compiling
                  ? "loading"
                  : "downloading",
          error: rec.error ? String(rec.error) : undefined,
          visual: false,
          indeterminate: rec.status !== "ready" && !compiling && unknownTotal,
        });
      });
      this.textModel = await models.load("gemma");
      report = false;
      this.inner = this;
      this.mock = false;
      this.visual = false;
      this.ready = true;
      onProgress?.({
        phase: "model",
        percent: 100,
        file: null,
        status: "ready",
        visual: false,
      });
    } catch (err) {
      report = false;
      console.warn(
        "EmbeddingGemma 2 unavailable; using on-device name embeddings.",
        err
      );
      this.inner = new MockEmbedder();
      this.mock = true;
      this.visual = false;
      this.ready = true;
      await this.inner.load(onProgress);
    }
  }

  private async runText(text: string): Promise<Float32Array> {
    if (this.mock || !this.textModel) return this.inner.embedText(text);
    try {
      const pipe = this.textModel as (input: string, opts?: object) => Promise<unknown>;
      const out = await pipe(text, { pooling: "mean", normalize: true });
      const data = extractTensor(out);
      if (data) return data;
    } catch (err) {
      console.warn("Text embedding failed; falling back to mock.", err);
    }
    return mockEmbed(text);
  }

  async embedQuery(text: string): Promise<Float32Array> {
    await this.load();
    if (this.mock) return this.inner.embedQuery(text);
    return this.runText(queryPrompt(text));
  }

  async embedText(text: string): Promise<Float32Array> {
    await this.load();
    if (this.mock) return this.inner.embedText(text);
    return this.runText(documentPrompt(text));
  }

  async embedImageBytes(
    bytes: Uint8Array,
    hint?: string
  ): Promise<Float32Array | null> {
    await this.load();
    if (this.mock) return this.inner.embedImageBytes(bytes, hint);
    try {
      const { RawImage } = await import("@huggingface/transformers");
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer]);
      const img = await RawImage.fromBlob(blob);
      const pipe = this.textModel as ((input: unknown, opts?: object) => Promise<unknown>) | null;
      if (typeof pipe === "function") {
        try {
          const out = await pipe(img, {
            pooling: "mean",
            normalize: true,
          });
          const data = extractTensor(out);
          if (data) {
            this.visual = true;
            return data;
          }
        } catch {
          // Text-only ONNX build: do not store a dummy `image:WxH` vector.
        }
      }
    } catch {
      // Bytes were not a decodeable image.
    }
    return null;
  }

  async embedAudio(
    samples: Float32Array,
    sampleRate: number
  ): Promise<Float32Array | null> {
    await this.load();
    if (this.mock) return this.inner.embedAudio(samples, sampleRate);
    return null;
  }

  async embedVideoFrames(frames: Uint8Array[]): Promise<Float32Array | null> {
    await this.load();
    if (this.mock) return this.inner.embedVideoFrames(frames);
    if (frames.length === 0) return null;
    return this.embedImageBytes(frames[Math.floor(frames.length / 2)], "clip");
  }
}

function extractTensor(out: unknown): Float32Array | null {
  if (!out) return null;
  if (out instanceof Float32Array) {
    return out.length === VECTOR_DIMS ? out : out.slice(0, VECTOR_DIMS);
  }
  if (Array.isArray(out) && typeof out[0] === "number") {
    return l2normalize(Float32Array.from(out.slice(0, VECTOR_DIMS)));
  }
  const rec = out as { data?: ArrayLike<number>; tolist?: () => unknown };
  if (rec.data) {
    const arr = Float32Array.from(rec.data);
    return arr.length >= VECTOR_DIMS
      ? l2normalize(arr.slice(0, VECTOR_DIMS))
      : l2normalize(arr);
  }
  if (typeof rec.tolist === "function") {
    const list = rec.tolist();
    const flat = flattenNums(list);
    if (flat.length > 0) return l2normalize(Float32Array.from(flat.slice(0, VECTOR_DIMS)));
  }
  return null;
}

function flattenNums(value: unknown): number[] {
  if (typeof value === "number") return [value];
  if (Array.isArray(value)) return value.flatMap(flattenNums);
  return [];
}

async function configureTransformersEnv(): Promise<void> {
  try {
    const { env } = await import("@huggingface/transformers");
    env.allowRemoteModels = true;
    const nodeLike = typeof process !== "undefined" && !!process.versions?.node;
    if (nodeLike) {
      // Electron's utilityProcess exposes a broken Cache API; Hub downloads
      // stall after the first small files (~4%) if we use it. Write weights
      // to the app data dir instead.
      env.useBrowserCache = false;
      env.useFSCache = true;
      env.allowLocalModels = true;
      try {
        const { modelsDir } = await import("./paths");
        env.cacheDir = modelsDir();
      } catch {
        // Keep the library default cache dir.
      }
    } else {
      try {
        env.allowLocalModels = false;
      } catch {
        // Older transformers.js builds omit this flag.
      }
      const cacheOk = await indexedDbAvailable();
      try {
        env.useBrowserCache = cacheOk;
      } catch {
        // Cache probe failed; continue without IndexedDB weights.
      }
    }
  } catch {
    // transformers.js env is optional until the pipeline import.
  }
}

export function createEmbedder(): Embedder {
  if (shouldUseMockEmbedder()) return new MockEmbedder();
  return new GemmaEmbedder();
}
