import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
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
