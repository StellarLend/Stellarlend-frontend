// @vitest-environment jsdom
import React from "react";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { REPO_URL } from "@/lib/site";
import { Footer } from "./footer";

describe("Footer", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses NEXT_PUBLIC_SITE_URL for live-site link and REPO_URL for GitHub", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://preview.example");

    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <Footer />
      </NextIntlClientProvider>,
    );

    const liveSiteLink = screen.getByRole("link", { name: en.footer.liveSite });
    expect(liveSiteLink.getAttribute("href")).toBe("https://preview.example");

    const githubLink = screen.getByRole("link", { name: en.footer.github });
    expect(githubLink.getAttribute("href")).toBe(REPO_URL);

    const contractsLink = screen.getByRole("link", { name: en.footer.contracts });
    expect(contractsLink.getAttribute("href")).toBe(
      "https://github.com/StellarLend/stellarlend-contracts",
    );
  });
});

function renderFooter(locale: "en" | "es" = "en") {
  const messages = locale === "es" ? es : en;
  return render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <Footer />
    </NextIntlClientProvider>,
  );
}

describe("Footer links by locale", () => {
  it("en: renders the GitHub repo link", () => {
    renderFooter("en");
    const link = screen.getByRole("link", { name: en.footer.github });
    expect(link.getAttribute("href")).toBe(
      "https://github.com/StellarLend/Stellarlend-frontend",
    );
  });

  it("en: renders the live site link", () => {
    renderFooter("en");
    const link = screen.getByRole("link", { name: en.footer.liveSite });
    expect(link.getAttribute("href")).toBe(
      "https://stellarlend-frontend-tau.vercel.app",
    );
  });

  it("en: renders the testnet notice", () => {
    renderFooter("en");
    expect(screen.getByText(en.footer.notice)).toBeTruthy();
  });

  it("es: renders the GitHub repo link in Spanish", () => {
    renderFooter("es");
    const link = screen.getByRole("link", { name: es.footer.github });
    expect(link.getAttribute("href")).toBe(
      "https://github.com/StellarLend/Stellarlend-frontend",
    );
  });

  it("es: renders the live site link in Spanish", () => {
    renderFooter("es");
    const link = screen.getByRole("link", { name: es.footer.liveSite });
    expect(link.getAttribute("href")).toBe(
      "https://stellarlend-frontend-tau.vercel.app",
    );
  });

  it("es: renders the localized testnet notice", () => {
    renderFooter("es");
    expect(screen.getByText(es.footer.notice)).toBeTruthy();
  });

  it("renders exactly three links", () => {
    renderFooter("en");
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(3);
  });
});
