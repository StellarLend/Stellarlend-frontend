// @vitest-environment jsdom
import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import { Footer } from "@/components/footer";

function renderFooter(locale: "en" | "es" = "en") {
  const messages = locale === "es" ? esMessages : enMessages;
  return render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <Footer />
    </NextIntlClientProvider>,
  );
}

describe("Footer", () => {
  it("en: renders the GitHub repo link", () => {
    renderFooter("en");
    const link = screen.getByRole("link", { name: enMessages.footer.github });
    expect(link.getAttribute("href")).toBe(
      "https://github.com/StellarLend/Stellarlend-frontend",
    );
  });

  it("en: renders the live site link", () => {
    renderFooter("en");
    const link = screen.getByRole("link", { name: enMessages.footer.liveSite });
    expect(link.getAttribute("href")).toBe(
      "https://stellarlend-frontend-tau.vercel.app",
    );
  });

  it("en: renders the testnet notice", () => {
    renderFooter("en");
    expect(screen.getByText(enMessages.footer.notice)).toBeTruthy();
  });

  it("es: renders the GitHub repo link in Spanish", () => {
    renderFooter("es");
    const link = screen.getByRole("link", { name: esMessages.footer.github });
    expect(link.getAttribute("href")).toBe(
      "https://github.com/StellarLend/Stellarlend-frontend",
    );
  });

  it("es: renders the live site link in Spanish", () => {
    renderFooter("es");
    const link = screen.getByRole("link", { name: esMessages.footer.liveSite });
    expect(link.getAttribute("href")).toBe(
      "https://stellarlend-frontend-tau.vercel.app",
    );
  });

  it("es: renders the localized testnet notice", () => {
    renderFooter("es");
    expect(screen.getByText(esMessages.footer.notice)).toBeTruthy();
  });

  it("renders exactly two links", () => {
    renderFooter("en");
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(2);
  });
});
