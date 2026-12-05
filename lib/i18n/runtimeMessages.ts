import { en, type MessageKey } from "./messages/en";

/**
 * English strings emitted by filesystem helpers that the UI localizes
 * after the fact. Keys are taken from the English catalog so the map cannot
 * drift from {@link en}.
 */
const runtimeMessageKeyList = [
  "error.openFolder",
  "error.listFolder",
  "error.permission",
] as const satisfies readonly MessageKey[];

export type RuntimeMessageKey = (typeof runtimeMessageKeyList)[number];

export const runtimeMessageKeys: Record<string, MessageKey> = Object.fromEntries(
  runtimeMessageKeyList.map((key) => [en[key], key])
);

/** English strings currently expected from runtime emitters (for tests). */
export const runtimeEnglishMessages: readonly string[] = runtimeMessageKeyList.map(
  (key) => en[key]
);
