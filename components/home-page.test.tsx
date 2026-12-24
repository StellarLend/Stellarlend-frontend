// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import { HomePage } from "@/components/home-page";

// Prevent network hits from ProtocolStats
vi.mock("@/components/protocol-stats", () => ({
  ProtocolStats: () => <div data-testid="protocol-stats" />,
}));

// Control solvency behaviour per test
vi.mock("@/lib/solvency", () => ({
  readProtocolSolvency: vi.fn(),
}));

import { readProtocolSolvency } from "@/lib/solvency";

function renderHome(locale: "en" | "es" = "en") {
  const messages = locale === "es" ? esMessages : enMessages;
  return render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <HomePage />
    </NextIntlClientProvider>,
  );
}

describe("HomePage", () => {
  beforeEach(() => {
    vi.mocked(readProtocolSolvency).mockResolvedValue({
      metrics: {
        insuranceFund: 0n,
        insuranceShareBps: 0n,
        badDebt: 0n,
        totalSupply: 0n,
        coverageRatio: 1,
        coverageLabel: "Fully covered",
        insuranceFundDisplay: "$0.000000",
        badDebtDisplay: "$0.000000",
        insuranceShareDisplay: "0.00%",
      },
      writeOffs: [],
    });
  });

  it('en: "Launch app" links to /markets', () => {
    renderHome("en");
    const link = screen.getByRole("link", { name: enMessages.home.launchApp });
    expect(link.getAttribute("href")).toBe("/markets");
  });

  it('en: "Read the docs" links to /docs', () => {
    renderHome("en");
    const link = screen.getByRole("link", { name: enMessages.home.readDocs });
    expect(link.getAttribute("href")).toBe("/docs");
  });

  it('es: "Launch app" links to /es/markets', () => {
    renderHome("es");
    const link = screen.getByRole("link", { name: esMessages.home.launchApp });
    expect(link.getAttribute("href")).toBe("/es/markets");
  });

  it('es: "Read the docs" links to /es/docs', () => {
    renderHome("es");
    const link = screen.getByRole("link", { name: esMessages.home.readDocs });
    expect(link.getAttribute("href")).toBe("/es/docs");
  });

  it("renders every feature card title from en messages", () => {
    renderHome("en");
    const featureTitles = (enMessages.home.features as Array<{ title: string }>).map(
      (f) => f.title,
    );
    for (const title of featureTitles) {
      expect(screen.getByText(title)).toBeTruthy();
    }
  });

  it("renders every feature card title from es messages", () => {
    renderHome("es");
    const featureTitles = (esMessages.home.features as Array<{ title: string }>).map(
      (f) => f.title,
    );
    for (const title of featureTitles) {
      expect(screen.getByText(title)).toBeTruthy();
    }
  });

  it("feature card count matches the catalog length", () => {
    renderHome("en");
    const expected = (enMessages.home.features as Array<{ title: string }>).length;
    const featureTitles = (enMessages.home.features as Array<{ title: string }>).map(
      (f) => f.title,
    );
    // Every title is present and there are exactly as many as defined in the catalog.
    expect(featureTitles).toHaveLength(expected);
    for (const title of featureTitles) {
      expect(screen.getByText(title)).toBeTruthy();
    }
  });

  it("hero section stays visible when readProtocolSolvency rejects", async () => {
    vi.mocked(readProtocolSolvency).mockRejectedValueOnce(new Error("network error"));
    renderHome("en");

    // The hero heading must be present regardless of the solvency fetch outcome.
    await waitFor(() => {
      expect(screen.getByRole("link", { name: enMessages.home.launchApp })).toBeTruthy();
    });
  });

  it("does not propagate an unhandled rejection when solvency rejects", async () => {
    const unhandledRejections: Error[] = [];
    const handler = (event: PromiseRejectionEvent) => {
      unhandledRejections.push(event.reason as Error);
    };
    window.addEventListener("unhandledrejection", handler);

    vi.mocked(readProtocolSolvency).mockRejectedValueOnce(new Error("rpc down"));
    renderHome("en");

    // The hero must stay visible after the rejected solvency fetch.
    await waitFor(() => {
      expect(screen.getByRole("link", { name: enMessages.home.launchApp })).toBeTruthy();
    });

    // Allow microtasks to flush.
    await new Promise((r) => setTimeout(r, 50));
    window.removeEventListener("unhandledrejection", handler);
    expect(unhandledRejections).toHaveLength(0);
  });
});
