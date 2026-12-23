import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import enMessages from "@/messages/en.json";
import AmmLoading from "@/app/[locale]/amm/loading";
import FlashLoansLoading from "@/app/[locale]/flash-loans/loading";
import HistoryLoading from "@/app/[locale]/history/loading";
import MultisigLoading from "@/app/[locale]/multisig/loading";

vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn(async (namespace?: string) => {
    const messages =
      namespace && namespace in enMessages
        ? (enMessages[namespace as keyof typeof enMessages] as Record<
            string,
            string
          >)
        : {};
    return (key: string) => messages[key] ?? key;
  }),
}));

const LOADING_COMPONENTS = [
  { name: "amm", Component: AmmLoading },
  { name: "history", Component: HistoryLoading },
  { name: "flash-loans", Component: FlashLoansLoading },
  { name: "multisig", Component: MultisigLoading },
] as const;

function findLoadingFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findLoadingFiles(fullPath));
    } else if (entry.name === "loading.tsx") {
      results.push(fullPath);
    }
  }
  return results;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

describe("locale loading skeletons", () => {
  it.each(LOADING_COMPONENTS)(
    "renders $name loading.tsx with no props and shows common.loading status region",
    async ({ Component }) => {
      const element = await Component();
      render(element);

      const status = screen.getByRole("status", {
        name: enMessages.common.loading,
      });
      expect(status).toBeInTheDocument();
      expect(status).toHaveAttribute("aria-busy", "true");
    }
  );

  it("does not declare or access params in any app/[locale]/**/loading.tsx", () => {
    const localeDir = path.resolve(process.cwd(), "app/[locale]");
    const loadingFiles = findLoadingFiles(localeDir);

    expect(loadingFiles.length).toBeGreaterThanOrEqual(
      LOADING_COMPONENTS.length
    );

    for (const filePath of loadingFiles) {
      const source = stripComments(fs.readFileSync(filePath, "utf8"));
      expect(
        source,
        `${path.relative(process.cwd(), filePath)} must not reference params because Next.js does not pass params to loading.tsx`
      ).not.toMatch(/\bparams\b/);
    }
  });
});
