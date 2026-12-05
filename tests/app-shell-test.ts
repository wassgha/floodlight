import { DEMO_RESULTS, filterDemoResults } from "../lib/demoResults";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

assert(DEMO_RESULTS.length === 5, "five preview results");
assert(filterDemoResults("").length === 5, "empty query shows all");
assert(filterDemoResults("photo").every((r) => r.kind === "photo"), "photo filter");
assert(filterDemoResults("zebra").some((r) => r.id === "video"), "preview terms match zebra");
assert(filterDemoResults("invoice-number-xyz").length === 0, "unknown query is empty");
assert(filterDemoResults("CODE").some((r) => r.id === "code"), "kind match is case-insensitive");
assert(
  DEMO_RESULTS.every((r) => r.titleKey.startsWith("demo.") && r.metaKey.startsWith("demo.")),
  "preview copy lives in the message catalog"
);

console.log("ALL APP SHELL TESTS PASSED");
