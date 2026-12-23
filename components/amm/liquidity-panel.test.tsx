import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render as rtlRender, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import LiquidityPanel from "./liquidity-panel";
import { calculateMintShares } from "@/lib/amm/liquidity-math";
import type { PoolSnapshot } from "@/lib/amm/liquidity-client";
import { readPool, submitLiquidityAction } from "@/lib/amm/liquidity-client";

const renderWithIntl = (locale = "en", messages: any = enMessages) =>
  rtlRender(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <LiquidityPanel />
    </NextIntlClientProvider>,
  );

const walletState = vi.hoisted(() => ({
  address: "GUSER123456789012345678901234567890123456789012345678901234" as string | null,
}));

vi.mock("@/components/wallet", () => ({
  useWallet: () => ({
    address: walletState.address,
    openPicker: vi.fn(),
  }),
}));

vi.mock("@/lib/config", () => ({
  config: {
    ammId: "CAMM1234567890123456789012345678901234567890123456789012345",
    ammTokenAId: "CTOKENA12345678901234567890123456789012345678901234567890123",
    ammTokenBId: "CTOKENB12345678901234567890123456789012345678901234567890123",
  },
  explorer: (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`,
}));

vi.mock("@/lib/amm/liquidity-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/amm/liquidity-client")>();
  return {
    ...actual,
    readPool: vi.fn(),
    submitLiquidityAction: vi.fn(),
  };
});

const mockReadPool = vi.mocked(readPool);
const mockSubmitLiquidityAction = vi.mocked(submitLiquidityAction);

const mockSnapshot: PoolSnapshot = {
  reserveA: 1_000_000_000_000n, // 100,000 tokens with 7 decimals
  reserveB: 1_000_000_000_000n,
  totalSupply: 1_000_000_000_000n,
  minimumReserve: 1_000_000n,
  userShares: 10_000_000_000n, // 1,000 LP shares
  feeBps: 30n,
  tokenA: { decimals: 7, balance: 50_000_000_000n, trustline: "active" }, // 5,000 tokens
  tokenB: { decimals: 7, balance: 50_000_000_000n, trustline: "active" },
  ledger: 123456,
  fetchedAt: 1000,
};

describe("LiquidityPanel component", () => {
  beforeEach(() => {
    walletState.address = "GUSER123456789012345678901234567890123456789012345678901234";
    mockReadPool.mockReset();
    mockReadPool.mockResolvedValue(mockSnapshot);
    mockSubmitLiquidityAction.mockReset();
  });

  it("shows a loading state then token balances from the mocked snapshot", async () => {
    let resolvePool!: (snapshot: PoolSnapshot) => void;
    mockReadPool.mockReturnValueOnce(
      new Promise<PoolSnapshot>((resolve) => {
        resolvePool = resolve;
      }),
    );

    renderWithIntl();

    expect(screen.getByText("Loading pool and token balances…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm deposit" })).toBeDisabled();

    await act(async () => {
      resolvePool(mockSnapshot);
    });

    expect(await screen.findAllByText("Soroban balance: 5000")).toHaveLength(2);
    expect(screen.getAllByText("Active")).toHaveLength(2);
    expect(screen.queryByText("Loading pool and token balances…")).not.toBeInTheDocument();
    expect(mockReadPool).toHaveBeenCalledWith(walletState.address);
  });

  it("disables submit and shows the validation message for zero or insufficient amounts", async () => {
    const user = userEvent.setup();
    renderWithIntl();
    await screen.findAllByText("Soroban balance: 5000");

    const amountA = screen.getByLabelText("Token A amount");
    const amountB = screen.getByLabelText("Token B amount");
    const submit = screen.getByRole("button", { name: "Confirm deposit" });

    await user.type(amountA, "0");
    await user.type(amountB, "0");
    expect(submit).toBeDisabled();
    expect(screen.getByText("This deposit is too small to mint any LP shares.")).toBeInTheDocument();

    await user.clear(amountA);
    await user.type(amountA, "6000");
    await user.clear(amountB);
    await user.type(amountB, "10");
    expect(submit).toBeDisabled();
    expect(screen.getByText("Insufficient Token A balance for this deposit.")).toBeInTheDocument();

    await user.clear(amountA);
    await user.type(amountA, "not-a-number");
    expect(submit).toBeDisabled();
  });

  it("shows the expected LP shares from liquidity-math in the add preview", async () => {
    const user = userEvent.setup();
    renderWithIntl();
    await screen.findAllByText("Soroban balance: 5000");

    await user.type(screen.getByLabelText("Token A amount"), "10");
    await user.type(screen.getByLabelText("Token B amount"), "10");

    const expected = calculateMintShares(
      mockSnapshot.totalSupply,
      100_000_000n,
      100_000_000n,
      mockSnapshot.reserveA,
      mockSnapshot.reserveB,
    );
    expect(expected.ok).toBe(true);
    if (!expected.ok) return;
    expect(expected.value.shares).toBe(100_000_000n);

    const sharesLabel = screen.getByText("LP shares minted");
    expect(sharesLabel.parentElement).toHaveTextContent(expected.value.shares.toString());
    expect(screen.getByRole("button", { name: "Confirm deposit" })).toBeEnabled();
  });

  it("submits the parsed bigint add action and shows the returned hash", async () => {
    const user = userEvent.setup();
    mockSubmitLiquidityAction.mockResolvedValueOnce("txhash_add_123");
    renderWithIntl();
    await screen.findAllByText("Soroban balance: 5000");

    await user.type(screen.getByLabelText("Token A amount"), "1.5");
    await user.type(screen.getByLabelText("Token B amount"), "2");
    await user.click(screen.getByRole("button", { name: "Confirm deposit" }));

    await waitFor(() => {
      expect(mockSubmitLiquidityAction).toHaveBeenCalledWith(
        walletState.address,
        { kind: "add", amountA: 15_000_000n, amountB: 20_000_000n },
        mockSnapshot,
        expect.any(Function),
      );
    });
    expect(await screen.findByText(/Transaction confirmed: txhash_add_123/)).toBeInTheDocument();
    await waitFor(() => expect(mockReadPool).toHaveBeenCalledTimes(2));
  });

  it("submits the parsed bigint remove action from the remove tab", async () => {
    const user = userEvent.setup();
    mockSubmitLiquidityAction.mockResolvedValueOnce("txhash_remove_456");
    renderWithIntl();
    await screen.findAllByText("Soroban balance: 5000");

    await user.click(screen.getByRole("button", { name: "Remove liquidity" }));
    await user.type(screen.getByLabelText("LP shares to burn"), "1000000000");
    await user.click(screen.getByRole("button", { name: "Confirm withdrawal" }));

    await waitFor(() => {
      expect(mockSubmitLiquidityAction).toHaveBeenCalledWith(
        walletState.address,
        { kind: "remove", shares: 1_000_000_000n },
        mockSnapshot,
        expect.any(Function),
      );
    });
    expect(await screen.findByText(/Transaction confirmed: txhash_remove_456/)).toBeInTheDocument();
  });

  it("shows the error message and re-enables the button when submit rejects", async () => {
    const user = userEvent.setup();
    mockSubmitLiquidityAction.mockRejectedValueOnce(new Error("rpc node unavailable"));
    renderWithIntl();
    await screen.findAllByText("Soroban balance: 5000");

    await user.type(screen.getByLabelText("Token A amount"), "10");
    await user.type(screen.getByLabelText("Token B amount"), "10");
    const submit = screen.getByRole("button", { name: "Confirm deposit" });
    await user.click(submit);

    expect(await screen.findByText("rpc node unavailable")).toBeInTheDocument();
    await waitFor(() => expect(submit).toBeEnabled());
    expect(submit).toHaveTextContent("Confirm deposit");
    expect(mockSubmitLiquidityAction).toHaveBeenCalledTimes(1);
  });

  it("renders in Spanish", async () => {
    renderWithIntl("es", esMessages);
    expect(screen.getByRole("heading", { name: "Liquidez" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Añadir liquidez" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirmar depósito" })).toBeInTheDocument();
    expect(await screen.findAllByText("Balance en Soroban: 5000")).toHaveLength(2);
  });
});
