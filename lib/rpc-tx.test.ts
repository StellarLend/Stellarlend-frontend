// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { rpc } from "@stellar/stellar-sdk";
import { getRpcServer, pollTransactionStatus, classifySendResult } from "./rpc-tx";

describe("lib/rpc-tx", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses object options and polls until the transaction succeeds", async () => {
    vi.useFakeTimers();
    const getTransaction = vi
      .fn()
      .mockResolvedValueOnce({
        status: rpc.Api.GetTransactionStatus.NOT_FOUND,
      })
      .mockResolvedValueOnce({
        status: rpc.Api.GetTransactionStatus.SUCCESS,
        ledger: 123,
      });
    const server = { getTransaction } as unknown as rpc.Server;

    const result = pollTransactionStatus("tx-hash", {
      server,
      timeoutMs: 2_000,
      intervalMs: 250,
    });
    await vi.advanceTimersByTimeAsync(250);

    await expect(result).resolves.toMatchObject({
      status: rpc.Api.GetTransactionStatus.SUCCESS,
      ledger: 123,
    });
    expect(getTransaction).toHaveBeenNthCalledWith(1, "tx-hash");
    expect(getTransaction).toHaveBeenNthCalledWith(2, "tx-hash");
  });

  it("passes failed transaction details through parseError", async () => {
    const parseError = vi.fn((message: string) => `parsed: ${message}`);
    const server = {
      getTransaction: vi.fn().mockResolvedValue({
        status: rpc.Api.GetTransactionStatus.FAILED,
        resultXdr: {
          toXDR: (format: string) =>
            format === "base64" ? "encoded-contract-error" : "",
        },
      }),
    } as unknown as rpc.Server;

    await expect(
      pollTransactionStatus("tx-failed", { server, parseError }),
    ).rejects.toThrow(
      "Transaction failed on-chain: parsed: encoded-contract-error",
    );
    expect(parseError).toHaveBeenCalledWith("encoded-contract-error");
  });

  it("times out while the transaction remains unavailable", async () => {
    vi.useFakeTimers();
    const getTransaction = vi.fn().mockResolvedValue({
      status: rpc.Api.GetTransactionStatus.NOT_FOUND,
    });
    const server = { getTransaction } as unknown as rpc.Server;
    const polling = pollTransactionStatus("tx-timeout", {
      server,
      timeoutMs: 250,
      intervalMs: 100,
    });
    const rejection = expect(polling).rejects.toThrow(
      "Transaction timed out while waiting for confirmation: tx-timeout",
    );

    await vi.advanceTimersByTimeAsync(300);
    await rejection;
    expect(getTransaction).toHaveBeenCalledTimes(3);
  });

  it("aborts while waiting between polls", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const getTransaction = vi.fn().mockResolvedValue({
      status: rpc.Api.GetTransactionStatus.NOT_FOUND,
    });
    const server = { getTransaction } as unknown as rpc.Server;
    const polling = pollTransactionStatus("tx-abort", {
      server,
      timeoutMs: 2_000,
      intervalMs: 500,
      signal: controller.signal,
    });

    await vi.advanceTimersByTimeAsync(0);
    controller.abort(new Error("caller cancelled"));

    await expect(polling).rejects.toThrow("caller cancelled");
    expect(getTransaction).toHaveBeenCalledTimes(1);
  });

  it("aborts an in-flight RPC request", async () => {
    const controller = new AbortController();
    const getTransaction = vi.fn(
      () => new Promise<never>(() => {}),
    );
    const server = { getTransaction } as unknown as rpc.Server;
    const polling = pollTransactionStatus("tx-abort-request", {
      server,
      signal: controller.signal,
    });

    await Promise.resolve();
    controller.abort(new Error("request cancelled"));

    await expect(polling).rejects.toThrow("request cancelled");
    expect(getTransaction).toHaveBeenCalledWith("tx-abort-request");
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("cancelled before polling"));
    const getTransaction = vi.fn();
    const server = { getTransaction } as unknown as rpc.Server;

    await expect(
      pollTransactionStatus("tx-pre-aborted", {
        server,
        signal: controller.signal,
      }),
    ).rejects.toThrow("cancelled before polling");
    expect(getTransaction).not.toHaveBeenCalled();
  });

  it("returns a supplied RPC server without replacing it", () => {
    const server = {} as rpc.Server;
    expect(getRpcServer(server)).toBe(server);
  });

  it("creates an RPC server for the supplied URL without making a request", () => {
    const server = getRpcServer(undefined, "https://rpc.example.org");
    expect(server).toBeInstanceOf(rpc.Server);
    expect(server.serverURL.toString()).toBe("https://rpc.example.org/");
  });
});

describe("classifySendResult", () => {
  function makeResponse(
    status: "PENDING" | "DUPLICATE" | "TRY_AGAIN_LATER" | "ERROR",
    hash = "tx-hash",
    errorResult?: { toXDR: (format: string) => string },
  ): rpc.Api.SendTransactionResponse {
    return { status, hash, errorResult } as unknown as rpc.Api.SendTransactionResponse;
  }

  it("PENDING → submitted with the transaction hash", () => {
    const result = classifySendResult(makeResponse("PENDING", "abc123"));
    expect(result).toEqual({ kind: "submitted", hash: "abc123" });
  });

  it("DUPLICATE → submitted with the same hash so polling can proceed", () => {
    const result = classifySendResult(makeResponse("DUPLICATE", "dup-hash"));
    expect(result).toEqual({ kind: "submitted", hash: "dup-hash" });
  });

  it("TRY_AGAIN_LATER → busy with a user-visible message and no hash", () => {
    const result = classifySendResult(makeResponse("TRY_AGAIN_LATER"));
    expect(result.kind).toBe("busy");
    if (result.kind === "busy") {
      expect(result.message).toMatch(/busy/i);
    }
  });

  it("ERROR with errorResult → error carrying the base-64 XDR", () => {
    const errorResult = { toXDR: (format: string) => (format === "base64" ? "encoded-error-xdr" : "") };
    const result = classifySendResult(makeResponse("ERROR", "err-hash", errorResult));
    expect(result).toEqual({ kind: "error", message: "encoded-error-xdr" });
  });

  it("ERROR without errorResult → error with a fallback message", () => {
    const result = classifySendResult(makeResponse("ERROR", "err-hash", undefined));
    expect(result.kind).toBe("error");
    if (result.kind === "error") {
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it("TRY_AGAIN_LATER does not carry a hash — no polling should occur", () => {
    const result = classifySendResult(makeResponse("TRY_AGAIN_LATER"));
    expect(result).not.toHaveProperty("hash");
  });
});
