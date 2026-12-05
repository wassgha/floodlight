import type { MessageKey } from "@/lib/i18n";

export type DemoKind = "photo" | "document" | "audio" | "video" | "code";

export type DemoResult = {
  id: string;
  kind: DemoKind;
  titleKey: MessageKey;
  metaKey: MessageKey;
  kindKey: MessageKey;
  terms: string;
};

export const DEMO_RESULTS: DemoResult[] = [
  {
    id: "photo",
    kind: "photo",
    titleKey: "demo.photo.title",
    metaKey: "demo.photo.meta",
    kindKey: "demo.kind.photo",
    terms: "photo image dog beach heic",
  },
  {
    id: "document",
    kind: "document",
    titleKey: "demo.document.title",
    metaKey: "demo.document.meta",
    kindKey: "demo.kind.document",
    terms: "document pdf lease pets clause",
  },
  {
    id: "audio",
    kind: "audio",
    titleKey: "demo.audio.title",
    metaKey: "demo.audio.meta",
    kindKey: "demo.kind.audio",
    terms: "audio recording interview sleep podcast m4a",
  },
  {
    id: "video",
    kind: "video",
    titleKey: "demo.video.title",
    metaKey: "demo.video.meta",
    kindKey: "demo.kind.video",
    terms: "video zebra road safari mov",
  },
  {
    id: "code",
    kind: "code",
    titleKey: "demo.code.title",
    metaKey: "demo.code.meta",
    kindKey: "demo.kind.code",
    terms: "code retry backoff failed call typescript",
  },
];

export function filterDemoResults(query: string): DemoResult[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return DEMO_RESULTS;
  return DEMO_RESULTS.filter((result) => {
    const haystack = `${result.id} ${result.kind} ${result.terms}`.toLowerCase();
    return haystack.includes(needle);
  });
}
