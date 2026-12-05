import { en, type MessageKey } from "./messages/en";

/**
 * English strings emitted outside React that the UI localizes after the fact.
 * Keys are taken from the English catalog so the map cannot drift from {@link en}.
 */
const runtimeMessageKeyList = [
  "index.statusIdle",
  "index.statusReady",
  "search.noResults",
] as const satisfies readonly MessageKey[];

export type RuntimeMessageKey = (typeof runtimeMessageKeyList)[number];

export const runtimeEnglishMessages = runtimeMessageKeyList.map(
  (key) => en[key]
);

export const runtimeMessageKeys: Record<string, RuntimeMessageKey> =
  Object.fromEntries(
    runtimeMessageKeyList.map((key) => [en[key], key])
  ) as Record<string, RuntimeMessageKey>;
