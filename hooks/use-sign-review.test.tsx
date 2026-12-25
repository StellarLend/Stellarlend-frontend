import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import enMessages from "@/messages/en.json";
import type { SignReviewSummary } from "@/lib/sign-review";
import { useSignReview } from "./use-sign-review";

afterEach(() => {
  cleanup();
});

const SUMMARY: SignReviewSummary = {
  contract: "CBAVZSICA7ECGQXSZT23DB6ZUL3HPHG47F2SIY3DI3J5AWCA2G5YPMGD",
  method: "deposit",
  args: [],
  baseFee: 100n,
  resourceFee: 52_341n,
  totalFee: 52_441n,
  totalFeeDisplay: "0.0052441 XLM",
  highFee: false,
  instructions: 0,
  readBytes: 0,
  writeBytes: 0,
  authEntries: [],
};

function Harness({ onResult }: { onResult: (confirmed: boolean) => void }) {
  const { confirm, dialog } = useSignReview();
  return (
    <>
      <button type="button" onClick={() => void confirm(SUMMARY).then(onResult)}>
        start
      </button>
      {dialog}
    </>
  );
}

function renderHarness() {
  const onResult = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <Harness onResult={onResult} />
    </NextIntlClientProvider>,
  );
  return { onResult };
}

describe("useSignReview", () => {
  it("resolves true when the user confirms", async () => {
    const user = userEvent.setup();
    const { onResult } = renderHarness();

    await user.click(screen.getByRole("button", { name: "start" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: enMessages.signReview.confirm }),
    );

    expect(onResult).toHaveBeenCalledWith(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("resolves false when the user cancels", async () => {
    const user = userEvent.setup();
    const { onResult } = renderHarness();

    await user.click(screen.getByRole("button", { name: "start" }));
    await user.keyboard("{Escape}");

    expect(onResult).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
