import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import GlobalError, { detectLocale } from "./global-error";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";

const mockReportError = vi.fn();

vi.mock("@/lib/report-error", () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}));

describe("detectLocale", () => {
  it("returns 'es' for /es and /es/* paths", () => {
    expect(detectLocale("/es")).toBe("es");
    expect(detectLocale("/es/markets")).toBe("es");
    expect(detectLocale("/es/docs/intro")).toBe("es");
  });

  it("returns 'en' for non-es paths", () => {
    expect(detectLocale("/")).toBe("en");
    expect(detectLocale("/markets")).toBe("en");
    expect(detectLocale("/en/markets")).toBe("en");
  });
});

describe("GlobalError", () => {
  beforeEach(() => {
    mockReportError.mockClear();
    window.history.pushState({}, "", "/");
  });

  it("renders English strings and lang='en' on default paths", () => {
    const error = Object.assign(new Error("Boom"), { digest: "err-123" });
    const reset = vi.fn();

    render(<GlobalError error={error} reset={reset} />);

    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByText(enMessages.errors.global.title)).toBeInTheDocument();
    expect(
      screen.getByText(enMessages.errors.global.description)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: enMessages.errors.global.tryAgain })
    ).toBeInTheDocument();
  });

  it("renders Spanish strings and lang='es' on /es/* paths", () => {
    window.history.pushState({}, "", "/es/markets");
    const error = new Error("Boom");
    const reset = vi.fn();

    render(<GlobalError error={error} reset={reset} />);

    expect(document.documentElement.lang).toBe("es");
    expect(screen.getByText(esMessages.errors.global.title)).toBeInTheDocument();
    expect(
      screen.getByText(esMessages.errors.global.description)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: esMessages.errors.global.tryAgain })
    ).toBeInTheDocument();
  });

  it("calls reportError once with boundary 'global-error' and digest", () => {
    const error = Object.assign(new Error("Fatal"), { digest: "digest-456" });
    const reset = vi.fn();

    render(<GlobalError error={error} reset={reset} />);

    expect(mockReportError).toHaveBeenCalledTimes(1);
    expect(mockReportError).toHaveBeenCalledWith(error, {
      boundary: "global-error",
      digest: "digest-456",
    });
  });

  it("calls reset once when retry button is clicked", () => {
    const error = new Error("Fatal");
    const reset = vi.fn();

    render(<GlobalError error={error} reset={reset} />);

    fireEvent.click(
      screen.getByRole("button", { name: enMessages.errors.global.tryAgain })
    );
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
