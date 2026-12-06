import { shortenHomePath } from "../hooks/useDisplayPath";
import { rankMatches, scoreMatch } from "../lib/search/match";
import { formatTime } from "../lib/search/format";
import { formatBytes, kindFromExtension, kindLabelKey, classifyKind } from "../lib/files/kinds";
import { hintKind, isInvoiceLike, pathMatchesPrefix } from "../lib/engine/search";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

assert(kindFromExtension("", true) === "folder", "folder");
assert(kindFromExtension("png", false) === "image", "png");
assert(kindFromExtension("PDF", false) === "pdf", "pdf case");
assert(kindFromExtension("mp4", false) === "video", "video");
assert(kindFromExtension("ts", false) === "code", "typescript");
assert(kindFromExtension("wav", false) === "audio", "audio");
assert(kindLabelKey("doc") === "kind.document", "doc label");
assert(kindLabelKey("screenshot") === "kind.screenshot", "screenshot label");
assert(classifyKind("Screen Shot 2024.png", "png", false) === "screenshot", "screenshot kind");
assert(hintKind("in a video") === "video", "video hint");
assert(isInvoiceLike("invoice 88"), "invoice-like query");
assert(pathMatchesPrefix("Photos/a.jpg", "Photos"), "prefix child");
assert(pathMatchesPrefix("Photos", "Photos"), "prefix self");
assert(!pathMatchesPrefix("Photos2/a.jpg", "Photos"), "not a prefix");
assert(pathMatchesPrefix("Photos/a.jpg", null), "null prefix is global");
assert(formatTime(63) === "1:03", "time format");
assert(formatBytes(0) === "—", "empty size");
assert(formatBytes(1536).includes("KB"), "kb");

const files = [
  { name: "sunset.png", path: "/Users/me/Pictures/sunset.png" },
  { name: "invoice-2024.pdf", path: "/Users/me/Documents/invoice-2024.pdf" },
  { name: "meeting.mp4", path: "/Users/me/Movies/meeting.mp4" },
  { name: "notes.md", path: "/Users/me/Documents/notes.md" },
];

assert(scoreMatch(files[0], "sunset") > 0, "name hit");
assert(scoreMatch(files[0], "zebra") === 0, "miss");
assert(scoreMatch(files[1], "invoice") > scoreMatch(files[3], "invoice"), "better name match");
assert(scoreMatch(files[0], "a sunset on the beach") > 0, "stopwords do not wipe a name hit");

const ranked = rankMatches(files, "doc");
assert(ranked.length >= 1, "path token");
assert(ranked.every((h) => h.score > 0), "positive scores");

const empty = rankMatches(files, "   ");
assert(empty.length === 0, "blank query");

assert(shortenHomePath("/Users/alex/Desktop/photo.png", "/Users/alex") === "~/Desktop/photo.png", "home prefix abbreviated");
assert(shortenHomePath("/Users/alexander/Desktop", "/Users/alex") === "/Users/alexander/Desktop", "sibling homes unchanged");
assert(shortenHomePath("c:/Users/Alex/photo.png", "C:\\Users\\alex", true) === "~/photo.png", "Windows separators and case normalized");

console.log("search tests passed");
