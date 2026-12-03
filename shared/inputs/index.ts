import type { CellDefinition, CellInstance, Composition, Locale, LocalizedContent } from "@zako.tv/frontend-protocol";
import { DomainError } from "@zako.tv/identity-protocol";
import { object, text } from "@zako.tv/security";

const locales: Locale[] = ["en", "zh-CN", "ja"];
function localizedText(value: unknown): Partial<Record<Locale, string>> {
  object(value, locales, "Localized text");
  const result: Partial<Record<Locale, string>> = {};
  for (const locale of locales) if (value[locale] !== undefined) {
    const entry = value[locale];
    text(entry, "Localized text", 1000);
    result[locale] = entry;
  }
  return result;
}
export function cellInput(value: unknown): CellDefinition {
  object(value, ["name", "kind", "content", "initialValue"], "Cell");
  const { name, kind, content, initialValue } = value;
  text(name, "Name", 120);
  if (kind !== "hero" && kind !== "notice" && kind !== "counter") throw new DomainError("INVALID_INPUT", "Unsupported cell kind");
  object(content, locales, "Content");
  const translated: Partial<Record<Locale, LocalizedContent>> = {};
  for (const locale of locales) if (content[locale] !== undefined) {
    const entry = content[locale];
    object(entry, ["title", "body", "actionLabel"], "Localized content");
    const { title, body, actionLabel } = entry;
    text(title, "Title", 200);
    text(body, "Body", 4000);
    if (actionLabel !== undefined) text(actionLabel, "Action label", 120);
    translated[locale] = { title, body, ...(actionLabel !== undefined ? { actionLabel } : {}) };
  }
  if (initialValue !== undefined && (typeof initialValue !== "number" || !Number.isSafeInteger(initialValue) || Math.abs(initialValue) > 1000000)) throw new DomainError("INVALID_INPUT", "Initial value must be an integer within the supported range");
  return { name, kind, content: translated, ...(typeof initialValue === "number" ? { initialValue } : {}) };
}
export function compositionInput(value: unknown): Omit<Composition, "createdBy"> {
  object(value, ["name", "title", "description", "renderer", "instances"], "Composition");
  const { name, title, description, renderer, instances } = value;
  text(name, "Name", 120);
  if (renderer !== "astro" && renderer !== "nunjucks") throw new DomainError("INVALID_INPUT", "Unsupported document renderer");
  if (!Array.isArray(instances) || instances.length < 1 || instances.length > 12) throw new DomainError("INVALID_INPUT", "A composition requires between one and twelve cells");
  const parsed: CellInstance[] = instances.map(instance => {
    object(instance, ["instanceId", "releaseId", "renderer"], "Cell instance");
    const { instanceId, releaseId, renderer } = instance;
    text(instanceId, "Instance identifier", 120);
    text(releaseId, "Release identifier", 128);
    if (renderer !== undefined && renderer !== "astro" && renderer !== "nunjucks") throw new DomainError("INVALID_INPUT", "Unsupported cell renderer");
    return { instanceId, releaseId, ...(renderer ? { renderer } : {}) };
  });
  return { name, title: localizedText(title), description: localizedText(description), renderer, instances: parsed };
}
