import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { WalletAdapter } from "../types";

// --- Vendor SDK mocks (same as adapter-contract.test.ts) ---

const freighterMocks = {
  isConnected: vi.fn(),
  isAllowed: vi.fn(),
  setAllowed: vi.fn(),
  requestAccess: vi.fn(),
  getAddress: vi.fn(),
  signTransaction: vi.fn(),
};

vi.mock("@stellar/freighter-api", () => ({
  isConnected: (...args: unknown[]) => freighterMocks.isConnected(...args),
  isAllowed: (...args: unknown[]) => freighterMocks.isAllowed(...args),
  setAllowed: (...args: unknown[]) => freighterMocks.setAllowed(...args),
  requestAccess: (...args: unknown[]) => freighterMocks.requestAccess(...args),
  getAddress: (...args: unknown[]) => freighterMocks.getAddress(...args),
  signTransaction: (...args: unknown[]) => freighterMocks.signTransaction(...args),
}));

const albedoMocks = {
  moduleLoaded: vi.fn(),
  publicKey: vi.fn(),
  tx: vi.fn(),
};

vi.mock("@albedo-link/intent", () => {
  albedoMocks.moduleLoaded();
  return {
    default: {
      publicKey: (...args: unknown[]) => albedoMocks.publicKey(...args),
      tx: (...args: unknown[]) => albedoMocks.tx(...args),
    },
  };
});

const xbullMocks = {
  moduleLoaded: vi.fn(),
  connect: vi.fn(),
  sign: vi.fn(),
  closeWallet: vi.fn(),
};

vi.mock("@creit.tech/xbull-wallet-connect", () => {
  xbullMocks.moduleLoaded();
  return {
    xBullWalletConnect: class MockXBullWalletConnect {
      connect() {
        return xbullMocks.connect();
      }
      sign(params: unknown) {
        return xbullMocks.sign(params);
      }
      closeWallet() {
        return xbullMocks.closeWallet();
      }
    },
  };
});

// --- Adapter imports (after mocks) ---
import { freighterAdapter } from "../freighter";
import { albedoAdapter } from "../albedo";
import { xbullAdapter } from "../xbull";
import { lobstrAdapter, rabetAdapter, hanaAdapter } from "../other";

// Import registry after mocks are set up
import { SUPPORTED_WALLETS, getWalletAdapter } from "../index";

describe("Wallet Registry (lib/wallets/index.ts)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.resetModules();
  });

  describe("Uniqueness and id format", () => {
    it("all wallet ids are unique", () => {
      const ids = SUPPORTED_WALLETS.map((w) => w.id);
      const uniqueIds = new Set(ids);
      expect(uniqueIds.size).toBe(ids.length);
    });

    it("all wallet ids match /^[a-z]+$/", () => {
      const idRegex = /^[a-z]+$/;
      for (const wallet of SUPPORTED_WALLETS) {
        expect(wallet.id).toMatch(idRegex);
      }
    });
  });

  describe("installUrl is https", () => {
    it("every entry has an https installUrl", () => {
      for (const wallet of SUPPORTED_WALLETS) {
        expect(wallet.installUrl).toBeDefined();
        expect(wallet.installUrl).toMatch(/^https:/);
      }
    });
  });

  describe("icon format", () => {
    it("every entry icon is a data:image/svg+xml URI", () => {
      for (const wallet of SUPPORTED_WALLETS) {
        expect(wallet.icon).toMatch(/^data:image\/svg\+xml/);
      }
    });
  });

  describe("loadAdapter returns matching adapter", () => {
    const walletCases = [
      { id: "freighter", name: "Freighter", adapter: freighterAdapter },
      { id: "xbull", name: "xBull", adapter: xbullAdapter },
      { id: "albedo", name: "Albedo", adapter: albedoAdapter },
      { id: "lobstr", name: "LOBSTR", adapter: lobstrAdapter },
      { id: "rabet", name: "Rabet", adapter: rabetAdapter },
      { id: "hana", name: "Hana", adapter: hanaAdapter },
    ];

    it.each(walletCases)(
      "$id: loadAdapter returns adapter with matching id and name",
      async ({ id, name, adapter }) => {
        const entry = SUPPORTED_WALLETS.find((w) => w.id === id);
        expect(entry).toBeDefined();

        const loadedAdapter = await entry!.loadAdapter();
        expect(loadedAdapter.id).toBe(id);
        expect(loadedAdapter.name).toBe(name);
        expect(loadedAdapter.icon).toBe(adapter.icon);
      }
    );
  });

  describe("getWalletAdapter", () => {
    it("returns adapter for known id", async () => {
      const adapter = await getWalletAdapter("freighter");
      expect(adapter).not.toBeNull();
      expect(adapter?.id).toBe("freighter");
      expect(adapter?.name).toBe("Freighter");
    });

    it("returns null for unknown id", async () => {
      const adapter = await getWalletAdapter("nope");
      expect(adapter).toBeNull();
    });

    it("returns null for empty string", async () => {
      const adapter = await getWalletAdapter("");
      expect(adapter).toBeNull();
    });

    it("returns null for non-existent id", async () => {
      const adapter = await getWalletAdapter("unknown-wallet");
      expect(adapter).toBeNull();
    });
  });

  describe("registry structure integrity", () => {
    it("SUPPORTED_WALLETS has expected number of entries", () => {
      expect(SUPPORTED_WALLETS.length).toBe(6);
    });

    it("every entry has all required fields", () => {
      for (const wallet of SUPPORTED_WALLETS) {
        expect(wallet.id).toBeTypeOf("string");
        expect(wallet.id.length).toBeGreaterThan(0);
        expect(wallet.name).toBeTypeOf("string");
        expect(wallet.name.length).toBeGreaterThan(0);
        expect(wallet.icon).toBeTypeOf("string");
        expect(wallet.icon.length).toBeGreaterThan(0);
        expect(typeof wallet.loadAdapter).toBe("function");
      }
    });

    it("loadAdapter returns a WalletAdapter with all required methods", async () => {
      for (const wallet of SUPPORTED_WALLETS) {
        const adapter = await wallet.loadAdapter();
        expect(adapter).toBeDefined();
        expect(typeof adapter.isAvailable).toBe("function");
        expect(typeof adapter.connect).toBe("function");
        expect(typeof adapter.signTransaction).toBe("function");
        expect(typeof adapter.disconnect).toBe("function");
      }
    });
  });
});