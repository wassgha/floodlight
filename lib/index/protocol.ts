import type {
  DriveProgress,
  DriveRow,
  EngineEvent,
  EngineStatus,
  KindCounts,
  SearchHit,
} from "../engine/types";

export type IndexRequestType =
  | "open"
  | "status"
  | "search"
  | "listPath"
  | "listDrives"
  | "addDrive"
  | "removeDrive"
  | "setDriveEnabled"
  | "index"
  | "pause"
  | "resume"
  | "previewCounts"
  | "onboard"
  | "setPrefs"
  | "needsOnboarding";

export interface IndexBridge {
  invoke: (type: IndexRequestType, payload?: unknown) => Promise<unknown>;
  subscribe: (fn: (event: EngineEvent) => void) => () => void;
}

export type {
  DriveProgress,
  DriveRow,
  EngineEvent,
  EngineStatus,
  KindCounts,
  SearchHit,
};
