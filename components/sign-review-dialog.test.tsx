import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import type { SignReviewSummary } from "@/lib/sign-review";
import { SignReviewDialog } from "./sign-review-dialog";

afterEach(() => {
  cleanup();
});

const SUMMARY: SignReviewSummary = {
  contract: "CBAVZSICA7ECGQXSZT23DB6ZUL3HPHG47F2SIY3DI3J5AWCA2G5YPMGD",
  method: "deposit",
  args: ["GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", 10_000_000n],
  baseFee: 100n,
  resourceFee: 52_341n,
  totalFee: 52_441n,
  totalFeeDisplay: "0.0052441 XLM",
  highFee: false,
  instructions: 1200,
  readBytes: 200,
  writeBytes: 100,
  authEntries: [
    {
      address: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      method: "deposit",
      contract: "CBAVZSICA7ECGQXSZT23DB6ZUL3HPHG47F2SIY3DI3J5AWCA2G5YPMGD",
    },
  ],
};

function renderDialog(
  overrides: Partial<SignReviewSummary> = {},
  handlers: { onConfirm?: () => void; onCancel?: () => void; locale?: "en" | "es" } = {},
) {
  const onConfirm = handlers.onConfirm ?? vi.fn();
  const onCancel = handlers.onCancel ?? vi.fn();
  const locale = handlers.locale ?? "en";
  const messages = locale === "es" ? esMessages : enMessages;

  const utils = render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <SignReviewDialog
        summary={{ ...SUMMARY, ...overrides }}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    </NextIntlClientProvider>,
  );

  return { ...utils, onConfirm, onCancel };
}

describe("SignReviewDialog", () => {
  it("is a labelled modal dialog", () => {
    renderDialog();

    const dialog = screen.getByRole("dialog", {
      name: enMessages.signReview.title,
    });
    expect(dialog).toHaveAttribute("aria-modal", "true");
  });

  it("shows the contract, method, fee, resources and auth entries", () => {
    renderDialog();

    expect(screen.getByText(SUMMARY.method)).toBeInTheDocument();
    expect(screen.getByText(SUMMARY.contract)).toBeInTheDocument();
    expect(screen.getByText("0.0052441 XLM")).toBeInTheDocument();
    expect(screen.getByText("1,200")).toBeInTheDocument();
    expect(
      screen.getByText(
        `${SUMMARY.authEntries[0].address} authorises deposit on ${SUMMARY.contract}`,
      ),
    ).toBeInTheDocument();
  });

  it("highlights a fee above the threshold", () => {
    renderDialog({ totalFee: 12_000_000n, totalFeeDisplay: "1.2 XLM", highFee: true });

    expect(screen.getByText("1.2 XLM")).toHaveClass("text-amber-400");
    expect(screen.getByText(enMessages.signReview.highFee)).toBeInTheDocument();
  });

  it("focuses the confirm button and calls onConfirm", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderDialog();

    const confirmButton = screen.getByRole("button", {
      name: enMessages.signReview.confirm,
    });
    expect(document.activeElement).toBe(confirmButton);

    await user.click(confirmButton);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("calls onCancel when Escape is pressed", async () => {
    const user = userEvent.setup();
    const { onCancel, onConfirm } = renderDialog();

    await user.keyboard("{Escape}");

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("calls onCancel from the cancel button", async () => {
    const user = userEvent.setup();
    const { onCancel } = renderDialog();

    await user.click(screen.getByRole("button", { name: enMessages.signReview.cancel }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("keeps Tab focus inside the dialog", async () => {
    const user = userEvent.setup();
    renderDialog();

    const cancelButton = screen.getByRole("button", {
      name: enMessages.signReview.cancel,
    });
    const confirmButton = screen.getByRole("button", {
      name: enMessages.signReview.confirm,
    });

    // Confirm is the last focusable element, so Tab wraps to the first one.
    await user.tab();
    expect(document.activeElement).toBe(cancelButton);

    await user.tab({ shift: true });
    expect(document.activeElement).toBe(confirmButton);
  });

  it("renders the Spanish catalogue without missing messages", () => {
    renderDialog({}, { locale: "es" });

    expect(
      screen.getByRole("dialog", { name: esMessages.signReview.title }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: esMessages.signReview.confirm }),
    ).toBeInTheDocument();
  });
});
