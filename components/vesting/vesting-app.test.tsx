import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import { VestingApp } from "./vesting-app";

const mockConfig = {
  vestingId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
};

const mockWallet = {
  address: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF" as string | null,
  signTransaction: vi.fn(async (xdr: string) => xdr),
  connect: vi.fn(async () => {}),
};

const mockReadVestingState = vi.fn();
const mockClaimAll = vi.fn();
const mockClaimPartial = vi.fn();

vi.mock("@/lib/config", () => ({
  get config() {
    return mockConfig;
  },
}));

vi.mock("@/components/wallet/wallet-context", () => ({
  useWallet: () => mockWallet,
}));

vi.mock("@/lib/vesting", async () => {
  const actual = await vi.importActual<typeof import("@/lib/vesting")>("@/lib/vesting");
  return {
    ...actual,
    readVestingState: (...args: unknown[]) => mockReadVestingState(...args),
    claimAll: (...args: unknown[]) => mockClaimAll(...args),
    claimPartial: (...args: unknown[]) => mockClaimPartial(...args),
  };
});

function renderVesting() {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <VestingApp />
    </NextIntlClientProvider>,
  );
}

describe("VestingApp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.vestingId = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
    mockWallet.address = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
    mockReadVestingState.mockResolvedValue({
      grants: [
        {
          totalAmount: 1000n,
          claimedAmount: 200n,
          startTs: 1000n,
          cliffSecs: 0n,
          durationSecs: 1000n,
          revoked: false,
          schedule: { type: "linear" },
        },
      ],
      claimableTotal: 300n,
      onChainVestedAt: 500n,
      computedVestedAt: 500n,
      vestedMatchesChain: true,
      isPaused: false,
      totalPausedSecs: 0n,
      asOfTs: 1500n,
    });
  });

  it("renders a not-configured state when vesting contract ID is empty", () => {
    mockConfig.vestingId = "";
    renderVesting();
    expect(screen.getByText(en.vesting.notConfiguredTitle)).toBeTruthy();
  });

  it("disables both claim buttons and shows explanation when paused", async () => {
    mockReadVestingState.mockResolvedValueOnce({
      grants: [],
      claimableTotal: 300n,
      onChainVestedAt: 500n,
      computedVestedAt: 500n,
      vestedMatchesChain: true,
      isPaused: true,
      totalPausedSecs: 50n,
      asOfTs: 1500n,
    });

    renderVesting();
    await waitFor(() => {
      expect(screen.getByText(en.vesting.pausedBanner)).toBeTruthy();
    });

    expect((screen.getByRole("button", { name: en.vesting.claimAllButton }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: en.vesting.claimPartialButton }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("rejects partial claim above claimable without calling signer", async () => {
    renderVesting();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: en.vesting.claimPartialButton })).toBeTruthy();
    });

    const input = screen.getByLabelText(en.vesting.partialAmountLabel);
    fireEvent.change(input, { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: en.vesting.claimPartialButton }));

    await waitFor(() => {
      expect(screen.getByText(en.vesting.partialExceeds)).toBeTruthy();
    });
    expect(mockClaimPartial).not.toHaveBeenCalled();
    expect(mockWallet.signTransaction).not.toHaveBeenCalled();
  });
});
