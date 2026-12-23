import { describe, expect, it, vi } from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import { SITE_NAME } from "../../lib/site";

const catalogs = { en, es } as const;

vi.mock("next-intl/server", () => ({
  getMessages: vi.fn(async ({ locale }: { locale: string }) => catalogs[locale as keyof typeof catalogs]),
  getTranslations: vi.fn(async ({ locale, namespace }: { locale: string; namespace: string }) => {
    const messages = catalogs[locale as keyof typeof catalogs];
    const parts = namespace.split(".");
    let node: Record<string, unknown> = messages;
    for (const part of parts) {
      node = node[part] as Record<string, unknown>;
    }
    return (key: string) => node[key] as string;
  }),
  setRequestLocale: vi.fn(),
}));

import { generateMetadata } from "./layout";

describe("app/[locale]/layout generateMetadata", () => {
  it("returns localized Spanish default title, template, and description", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ locale: "es" }),
    });

    expect(metadata.title).toEqual({
      default: es.meta.home.title,
      template: `%s | ${SITE_NAME}`,
    });
    expect(metadata.description).toBe(es.meta.home.description);
  });

  it("returns localized English default title, template, and description", async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ locale: "en" }),
    });

    expect(metadata.title).toEqual({
      default: en.meta.home.title,
      template: `%s | ${SITE_NAME}`,
    });
    expect(metadata.description).toBe(en.meta.home.description);
  });
});
