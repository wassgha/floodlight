import {
  UI_LOCALES,
  buildLocaleBootScript,
  formatRelativeTime,
  localizeRuntimeMessage,
  matchUiLocale,
  nsisInstallerLanguages,
  resolveUiLocale,
  runtimeEnglishMessages,
  runtimeMessageKeys,
  translate,
} from "../lib/i18n";
import { catalogs } from "../lib/i18n/catalogs";
import { en, type MessageKey } from "../lib/i18n/messages/en";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

assert(resolveUiLocale("system", ["zh-CN"]) === "zh-CN", "zh-CN detection");
assert(resolveUiLocale("system", ["zh-HK"]) === "zh-TW", "zh-HK → Traditional");
assert(resolveUiLocale("system", ["zh-TW"]) === "zh-TW", "zh-TW detection");
assert(resolveUiLocale("system", ["zh-Hans-CN"]) === "zh-CN", "zh-Hans");
assert(resolveUiLocale("system", ["ja-JP"]) === "ja", "japanese detection");
assert(resolveUiLocale("system", ["ko"]) === "ko", "korean detection");
assert(resolveUiLocale("system", ["es-MX"]) === "es", "spanish detection");
assert(resolveUiLocale("system", ["fr-CA"]) === "fr", "french detection");
assert(resolveUiLocale("system", ["de-AT"]) === "de", "german detection");
assert(resolveUiLocale("system", ["pt-BR"]) === "pt", "portuguese detection");
assert(resolveUiLocale("system", ["sv-SE"]) === "sv", "swedish detection");
assert(resolveUiLocale("sv", ["en-US"]) === "sv", "swedish manual override");
assert(resolveUiLocale("system", ["it-IT"]) === "it", "italian detection");
assert(resolveUiLocale("system", ["pt-PT", "en-US"]) === "pt", "portuguese ordered");
assert(resolveUiLocale("system", ["fr-FR", "en-US"]) === "fr", "ordered fallback");
assert(resolveUiLocale("system", ["xx-YY", "en-US"]) === "en", "unsupported then en");
assert(resolveUiLocale("system", []) === "en", "empty fallback");
assert(resolveUiLocale("ja", ["en-US"]) === "ja", "manual override");
assert(matchUiLocale("zh_TW") === "zh-TW", "underscore normalized");

assert(translate("zh-CN", "common.settings") === "设置", "Chinese settings");
assert(translate("ja", "common.settings") === "設定", "Japanese settings");
assert(translate("es", "common.settings") === "Ajustes", "Spanish settings");
assert(translate("pt", "common.settings") === "Configurações", "Portuguese settings");
assert(translate("sv", "common.settings") === "Inställningar", "Swedish settings");
assert(translate("it", "common.settings") === "Impostazioni", "Italian settings");
assert(
  translate("de", "banner.downloadFor", { name: "unused", platform: "Mac" }).includes("Mac"),
  "named interpolation"
);
assert(translate("en", "files.items", { count: 1 }) === "1 item", "singular items");
assert(translate("en", "files.itemsPlural", { count: 3 }) === "3 items", "plural items");

const ja = (key: MessageKey, params?: Record<string, string | number>) =>
  translate("ja", key, params);
assert(
  localizeRuntimeMessage("Could not open that folder.", ja).length > 0,
  "runtime error localization"
);
assert(localizeRuntimeMessage("Unknown diagnostic", ja) === "Unknown diagnostic", "fallback");

for (const english of runtimeEnglishMessages) {
  assert(runtimeMessageKeys[english], `runtime map covers ${english}`);
  const key = runtimeMessageKeys[english];
  assert(en[key] === english, `catalog matches runtime english for ${key}`);
}

const enKeys = Object.keys(en) as MessageKey[];
for (const locale of UI_LOCALES) {
  const catalog = catalogs[locale];
  for (const key of enKeys) {
    assert(typeof catalog[key] === "string" && catalog[key].length > 0, `${locale} missing ${key}`);
  }
  assert(
    Object.keys(catalog).length === enKeys.length,
    `${locale} has extra keys`
  );
}

assert(buildLocaleBootScript().includes("floodlight.ui-locale"), "boot script storage key");
assert(nsisInstallerLanguages().includes("en_US"), "nsis languages");
assert(
  formatRelativeTime("en", Date.now() - 30_000).length > 0,
  "relative time"
);

console.log("i18n tests passed");
