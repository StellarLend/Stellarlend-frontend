import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Market } from "./markets";

// Hoisted so the vi.mock factories below can use them.
const {
  mockConfig,
  mockExplorer,
  mockIsValidContractAddress,
  mockFetchLiveMarketParams,
} = vi.hoisted(() => {
  const mockConfig = {
    network: "testnet",
    lendingId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    oracleId: "",
    tokenId: "CBGTGJ7N722645526455264552645526455264552645526455264552",
    multisigId: "",
    ammId: "",
    ammTokenAId: "",
    ammTokenBId: "",
  };

  const mockExplorer = {
    contract: vi.fn((id: string) =>
      id.startsWith("C") && id.length === 56
        ? `https://stellar.expert/explorer/testnet/contract/${id}`
        : null
    ),
  };

  const mockIsValidContractAddress = vi.fn(
    (id?: string) => Boolean(id && id.startsWith("C") && id.length === 56)
  );

  const mockFetchLiveMarketParams = vi.fn();

  return {
    mockConfig,
    mockExplorer,
    mockIsValidContractAddress,
    mockFetchLiveMarketParams,
  };
});

vi.mock("./config", () => ({
  config: mockConfig,
  explorer: mockExplorer,
  isValidContractAddress: mockIsValidContractAddress,
}));

vi.mock("./market-params", () => ({
  fetchLiveMarketParams: mockFetchLiveMarketParams,
}));

import { getDocsContracts, getDocsData, getStaticDocsData } from "./docs-data";
import { MARKETS } from "./markets";

describe("lib/docs-data", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.lendingId =
      "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
    mockConfig.oracleId = "";
    mockConfig.tokenId =
      "CBGTGJ7N722645526455264552645526455264552645526455264552";
    mockConfig.multisigId = "";
    mockConfig.ammId = "";
    mockConfig.ammTokenAId = "";
    mockConfig.ammTokenBId = "";
  });

  it("falls back to Math.round(ltv * 10000) when ltvBps is missing", async () => {
    const customMarket: Market = {
      ...MARKETS[0],
      symbol: "XLM",
      ltv: 0.725,
      ltvBps: undefined,
    };
    mockFetchLiveMarketParams.mockResolvedValue([customMarket]);

    const data = await getDocsData();
    expect(data.markets[0].ltvBps).toBe(7250);
  });

  it("falls back to 8000 when liqThresholdBps is missing", async () => {
    const customMarket: Market = {
      ...MARKETS[0],
      symbol: "XLM",
      liqThresholdBps: undefined,
    };
    mockFetchLiveMarketParams.mockResolvedValue([customMarket]);

    const data = await getDocsData();
    expect(data.markets[0].liqThresholdBps).toBe(8000);
  });

  it("renders supplyCap: 0n as null and positive cap via formatTokenDisplay with market decimals", async () => {
    const zeroCapMarket: Market = {
      ...MARKETS[0],
      symbol: "XLM",
      decimals: 7,
      supplyCap: 0n,
      borrowCap: 0n,
    };
    const positiveCapMarket: Market = {
      ...MARKETS[0],
      symbol: "USDC",
      decimals: 6,
      supplyCap: 5_000_000n * 10n ** 6n,
      borrowCap: 2_500_000n * 10n ** 6n,
    };
    mockFetchLiveMarketParams.mockResolvedValue([
      zeroCapMarket,
      positiveCapMarket,
    ]);

    const data = await getDocsData();
    expect(data.markets[0].supplyCap).toBeNull();
    expect(data.markets[0].borrowCap).toBeNull();
    expect(data.markets[1].supplyCap).toBe("5,000,000 USDC");
    expect(data.markets[1].borrowCap).toBe("2,500,000 USDC");
  });

  it("formats BTC row caps with 8 decimals", () => {
    const btcMarket = MARKETS.find((m) => m.symbol === "BTC");
    expect(btcMarket).toBeDefined();
    expect(btcMarket?.decimals).toBe(8);

    const staticData = getStaticDocsData();
    const btcRow = staticData.markets.find((m) => m.symbol === "BTC");
    expect(btcRow).toBeDefined();
    expect(btcRow?.decimals).toBe(8);
    if (btcMarket?.supplyCap && btcMarket.supplyCap > 0n) {
      expect(btcRow?.supplyCap).toContain("BTC");
    }
  });

  it("yields explorerUrl: null for invalid or empty contract IDs", () => {
    mockConfig.oracleId = "invalid-contract-id";
    mockConfig.multisigId = "";

    const contracts = getDocsContracts();
    const lending = contracts.find((c) => c.key === "lending");
    const oracle = contracts.find((c) => c.key === "oracle");
    const multisig = contracts.find((c) => c.key === "multisig");

    expect(lending?.explorerUrl).toBe(
      `https://stellar.expert/explorer/testnet/contract/${mockConfig.lendingId}`
    );
    expect(lending?.source).toBe("chain");

    expect(oracle?.explorerUrl).toBeNull();
    expect(multisig?.explorerUrl).toBeNull();
    expect(multisig?.source).toBe("demo");
  });

  it("sets rpcFailed: true and demo sources when fetchLiveMarketParams throws", async () => {
    mockFetchLiveMarketParams.mockRejectedValue(new Error("RPC timeout"));

    const data = await getDocsData();

    expect(data.rpcFailed).toBe(true);
    expect(data.source).toBe("demo");
    expect(data.markets.every((m) => m.source === "demo")).toBe(true);
  });
});
