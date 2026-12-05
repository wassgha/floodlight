export { openEngineDb, migrate, vecLiteral, getMeta, setMeta } from "./db";
export { appDataRoot, indexDir, modelsDir } from "./paths";
export { listDrives, addDrive, removeDrive, setDriveEnabled } from "./drives";
export { createEmbedder, MockEmbedder, GemmaEmbedder, mockEmbed } from "./embedder";
export { crawlDrive, countKinds } from "./crawl";
export { extractFile, decodeWav } from "./extract";
export { Indexer } from "./indexer";
export { hybridSearch, hintKind, isInvoiceLike } from "./search";
export { formatTime } from "../search/format";
export { EngineHost, dispatchHost } from "./host";
export { fingerprint, SCHEMA_VERSION } from "./schema";
export type {
  DriveRow,
  SearchHit,
  SearchOptions,
  EngineStatus,
  EngineEvent,
  KindCounts,
  DriveProgress,
  ModelProgress,
} from "./types";
