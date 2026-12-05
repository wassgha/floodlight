export const VECTOR_DIMS = 768;
export const MODEL_ID = "onnx-community/embeddinggemma-2-ONNX";
export const MODEL_DTYPE = "q4";

export const PHOTO_MAX_EDGE = 1024;
export const SCREENSHOT_MAX_EDGE = 1536;
export const AUDIO_WINDOW_SEC = 30;
export const AUDIO_HOP_SEC = 25;
export const AUDIO_RATE = 16000;
export const VIDEO_FPS = 1;
export const VIDEO_CLIP_FRAMES = 16;
export const VIDEO_MAX_FRAMES = 1200;
export const PDF_FIRST_PAGES = 30;
export const PDF_THIN_TEXT = 40;
export const DOC_CHUNK_CHARS = 1800;
export const IMAGE_BATCH = 8;

export const INDEXABLE = new Set([
  "screenshot",
  "image",
  "pdf",
  "doc",
  "audio",
  "video",
]);

export const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".svn",
  ".hg",
  "__pycache__",
  ".next",
  "dist",
  ".cache",
  "Library",
  "$RECYCLE.BIN",
  "System Volume Information",
]);
