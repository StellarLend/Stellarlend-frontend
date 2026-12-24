import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import ErrorBoundary from "@/app/[locale]/error";
import { NextIntlClientProvider } from "next-intl";
import es from "@/messages/es.json";
import en from "@/messages/en.json";
import * as reportErrorModule from "@/lib/report-error";

describe("ErrorBoundary component (app/[locale]/error.tsx)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const renderWithLocale = (locale: "en" | "es", ui: React.ReactElement) => {
    const messages = locale === "es" ? es : en;
    return render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        {ui}
      </NextIntlClientProvider>
    );
  };

  it("renders Spanish translations, reports the digest, resets, and links to the localized home", () => {
    const reportErrorSpy = vi.spyOn(reportErrorModule, "reportError");
    const resetMock = vi.fn();
    const error = new Error("boom") as Error & { digest?: string };
    error.digest = "digest-abc";

    renderWithLocale("es", <ErrorBoundary error={error} reset={resetMock} />);

    expect(screen.getByText(es.errors.boundary.title)).toBeInTheDocument();
    expect(screen.getByText(es.errors.boundary.description)).toBeInTheDocument();
    expect(screen.getByText(/digest-abc/)).toBeInTheDocument();

    expect(reportErrorSpy).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ digest: "digest-abc" })
    );

    const retryBtn = screen.getByRole("button", { name: es.errors.boundary.tryAgain });
    fireEvent.click(retryBtn);
    expect(resetMock).toHaveBeenCalledTimes(1);

    const homeLink = screen.getByRole("link", { name: es.errors.boundary.goHome });
    expect(homeLink).toHaveAttribute("href", "/es");
  });

  it("links to the unprefixed home in the default locale", () => {
    vi.spyOn(reportErrorModule, "reportError");
    const error = new Error("boom");

    renderWithLocale("en", <ErrorBoundary error={error} reset={vi.fn()} />);

    expect(screen.getByText(en.errors.boundary.title)).toBeInTheDocument();
    const homeLink = screen.getByRole("link", { name: en.errors.boundary.goHome });
    expect(homeLink).toHaveAttribute("href", "/");
  });
});
