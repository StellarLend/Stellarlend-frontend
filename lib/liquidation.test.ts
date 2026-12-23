import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  Account,
  Address,
  StrKey,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import {
  buildLiquidateCall,
  previewLiquidation,
  submitLiquidation,
} from './liquidation';

describe('previewLiquidation', () => {
  it('should calculate actualRepay and seizedEstimate correctly for normal case', () => {
    const result = previewLiquidation({
      debt: 1000n,
      collateral: 2000n,
      closeFactorBps: 5000n, // 50%
      incentiveBps: 500n, // 5%
      amount: 400n,
    });

    // Max repayable = 1000 * 5000 / 10000 = 500
    // Actual repay = min(400, 500) = 400
    // Seized = (400 * 2000 * 10500) / (1000 * 10000) = 8,400,000,000 / 10,000,000 = 840

    expect(result.actualRepay).toBe(400n);
    expect(result.seizedEstimate).toBe(840n);
  });

  it('should cap actualRepay at close factor when amount exceeds max', () => {
    const result = previewLiquidation({
      debt: 1000n,
      collateral: 2000n,
      closeFactorBps: 5000n, // 50%
      incentiveBps: 500n, // 5%
      amount: 600n,
    });

    // Max repayable = 1000 * 5000 / 10000 = 500
    // Actual repay = min(600, 500) = 500

    expect(result.actualRepay).toBe(500n);
  });

  it('should handle amount equal to close factor cap', () => {
    const result = previewLiquidation({
      debt: 1000n,
      collateral: 2000n,
      closeFactorBps: 5000n, // 50%
      incentiveBps: 500n, // 5%
      amount: 500n,
    });

    expect(result.actualRepay).toBe(500n);
  });

  it('should handle amount below close factor cap', () => {
    const result = previewLiquidation({
      debt: 1000n,
      collateral: 2000n,
      closeFactorBps: 5000n, // 50%
      incentiveBps: 500n, // 5%
      amount: 100n,
    });

    expect(result.actualRepay).toBe(100n);
  });

  it('should return zero for zero debt', () => {
    const result = previewLiquidation({
      debt: 0n,
      collateral: 2000n,
      closeFactorBps: 5000n,
      incentiveBps: 500n,
      amount: 100n,
    });

    expect(result.actualRepay).toBe(0n);
    expect(result.seizedEstimate).toBe(0n);
  });

  it('should handle very large i128 values without overflow', () => {
    const result = previewLiquidation({
      debt: 10n ** 18n,
      collateral: 10n ** 18n,
      closeFactorBps: 5000n,
      incentiveBps: 500n,
      amount: 10n ** 17n,
    });

    expect(result.actualRepay).toBe(10n ** 17n);
    expect(result.seizedEstimate).toBeGreaterThanOrEqual(0n);
  });

  it('should calculate seized collateral with incentive correctly', () => {
    const result = previewLiquidation({
      debt: 100n,
      collateral: 200n,
      closeFactorBps: 5000n, // 50%
      incentiveBps: 1000n, // 10%
      amount: 50n,
    });

    // Max repayable = 100 * 5000 / 10000 = 50
    // Actual repay = 50
    // Seized = (50 * 200 * 11000) / (100 * 10000) = 110,000,000 / 1,000,000 = 110

    expect(result.actualRepay).toBe(50n);
    expect(result.seizedEstimate).toBe(110n);
  });

  it('should handle zero amount', () => {
    const result = previewLiquidation({
      debt: 1000n,
      collateral: 2000n,
      closeFactorBps: 5000n,
      incentiveBps: 500n,
      amount: 0n,
    });

    expect(result.actualRepay).toBe(0n);
    expect(result.seizedEstimate).toBe(0n);
  });

  it('should use floor division for close factor calculation', () => {
    const result = previewLiquidation({
      debt: 1001n,
      collateral: 2000n,
      closeFactorBps: 5000n, // 50%
      incentiveBps: 500n,
      amount: 1000n,
    });

    // Max repayable = 1001 * 5000 / 10000 = 5005 / 10 = 500 (floor)
    expect(result.actualRepay).toBe(500n);
  });

  it('should use floor division for seized calculation', () => {
    const result = previewLiquidation({
      debt: 3n,
      collateral: 2n,
      closeFactorBps: 10000n, // 100%
      incentiveBps: 0n,
      amount: 1n,
    });

    // Max repayable = 3 * 10000 / 10000 = 3
    // Actual repay = 1
    // Seized = (1 * 2 * 10000) / (3 * 10000) = 20000 / 30000 = 0 (floor)

    expect(result.actualRepay).toBe(1n);
    expect(result.seizedEstimate).toBe(0n);
  });

  it('should handle edge case where debt and collateral are equal', () => {
    const result = previewLiquidation({
      debt: 1000n,
      collateral: 1000n,
      closeFactorBps: 5000n,
      incentiveBps: 500n,
      amount: 500n,
    });

    // Seized = (500 * 1000 * 10500) / (1000 * 10000) = 5,250,000,000 / 10,000,000 = 525
    expect(result.actualRepay).toBe(500n);
    expect(result.seizedEstimate).toBe(525n);
  });

  it('should handle zero incentive', () => {
    const result = previewLiquidation({
      debt: 1000n,
      collateral: 2000n,
      closeFactorBps: 5000n,
      incentiveBps: 0n,
      amount: 500n,
    });

    // Seized = (500 * 2000 * 10000) / (1000 * 10000) = 10,000,000,000 / 10,000,000 = 1000
    expect(result.actualRepay).toBe(500n);
    expect(result.seizedEstimate).toBe(1000n);
  });
});

const TEST_LIQUIDATOR = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const TEST_BORROWER = 'GA5WUJ54Z23KILLCUOUNAKTPBVZWKMQVO4O6EQ5GHLAERIMLLHNCSKYH';
const TEST_CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 1));
const TEST_DEBT_ASSET = StrKey.encodeContract(Buffer.alloc(32, 2));
const TEST_COLLATERAL_ASSET = StrKey.encodeContract(Buffer.alloc(32, 3));

describe('buildLiquidateCall', () => {
  it('encodes liquidate with the five expected typed arguments', () => {
    const amount = 250_000_000n;
    const op = buildLiquidateCall({
      liquidator: TEST_LIQUIDATOR,
      borrower: TEST_BORROWER,
      debtAsset: TEST_DEBT_ASSET,
      collateralAsset: TEST_COLLATERAL_ASSET,
      amount,
      contractId: TEST_CONTRACT_ID,
    });

    const invokeHostFn = op.body().invokeHostFunctionOp().hostFunction().invokeContract();
    expect(invokeHostFn.functionName().toString()).toBe('liquidate');
    expect(Address.fromScAddress(invokeHostFn.contractAddress()).toString()).toBe(
      TEST_CONTRACT_ID,
    );

    const args = invokeHostFn.args();
    expect(args).toHaveLength(5);
    expect(scValToNative(args[0])).toBe(TEST_LIQUIDATOR);
    expect(scValToNative(args[1])).toBe(TEST_BORROWER);
    expect(scValToNative(args[2])).toBe(TEST_DEBT_ASSET);
    expect(scValToNative(args[3])).toBe(TEST_COLLATERAL_ASSET);
    expect(args[4].switch()).toBe(xdr.ScValType.scvI128());
    expect(scValToNative(args[4])).toBe(amount);
  });
});

describe('submitLiquidation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const baseParams = {
    liquidator: TEST_LIQUIDATOR,
    borrower: TEST_BORROWER,
    debtAsset: TEST_DEBT_ASSET,
    collateralAsset: TEST_COLLATERAL_ASSET,
    amount: 500_000n,
    contractId: TEST_CONTRACT_ID,
  };

  it('decodes PositionHealthy simulation error and never calls the signer', async () => {
    const signTransaction = vi.fn();
    const server = {
      getAccount: vi.fn().mockResolvedValue(new Account(TEST_LIQUIDATOR, '10')),
      simulateTransaction: vi.fn().mockResolvedValue({
        id: 'sim-err',
        latestLedger: 1,
        error: 'HostError: Error(Contract, #1011)',
      }),
      sendTransaction: vi.fn(),
      getTransaction: vi.fn(),
    } as unknown as rpc.Server;

    await expect(
      submitLiquidation(baseParams, signTransaction, server),
    ).rejects.toThrow('This position does not currently qualify for liquidation.');

    expect(signTransaction).not.toHaveBeenCalled();
    expect(server.sendTransaction).not.toHaveBeenCalled();
  });

  it('returns confirmed state with hash when getTransaction succeeds', async () => {
    const signTransaction = vi.fn().mockResolvedValue('signed-xdr-payload');
    vi.spyOn(rpc, 'assembleTransaction').mockReturnValue({
      build: () => ({
        toXDR: () => 'prepared-xdr-payload',
      }),
    } as unknown as ReturnType<typeof rpc.assembleTransaction>);

    const getTxRes = {
      status: rpc.Api.GetTransactionStatus.SUCCESS,
      ledger: 99,
    };
    const server = {
      getAccount: vi.fn().mockResolvedValue(new Account(TEST_LIQUIDATOR, '10')),
      simulateTransaction: vi.fn().mockResolvedValue({
        id: 'sim-ok',
        latestLedger: 1,
        events: [],
        transactionData: {},
        minResourceFee: '100',
        result: { auth: [], retval: xdr.ScVal.scvVoid() },
      }),
      sendTransaction: vi.fn().mockResolvedValue({
        status: 'PENDING',
        hash: 'confirmed-tx-hash-123',
      }),
      getTransaction: vi.fn().mockResolvedValue(getTxRes),
    } as unknown as rpc.Server;

    const res = await submitLiquidation(baseParams, signTransaction, server);

    expect(signTransaction).toHaveBeenCalledWith('prepared-xdr-payload', {
      networkPassphrase: expect.any(String),
      address: TEST_LIQUIDATOR,
    });
    expect(res).toEqual({
      hash: 'confirmed-tx-hash-123',
      status: 'confirmed',
      result: getTxRes,
    });
  });

  it('surfaces an error when getTransaction returns FAILED', async () => {
    const signTransaction = vi.fn().mockResolvedValue('signed-xdr-payload');
    vi.spyOn(rpc, 'assembleTransaction').mockReturnValue({
      build: () => ({
        toXDR: () => 'prepared-xdr-payload',
      }),
    } as unknown as ReturnType<typeof rpc.assembleTransaction>);

    const server = {
      getAccount: vi.fn().mockResolvedValue(new Account(TEST_LIQUIDATOR, '10')),
      simulateTransaction: vi.fn().mockResolvedValue({
        id: 'sim-ok',
        latestLedger: 1,
        events: [],
        transactionData: {},
        minResourceFee: '100',
        result: { auth: [], retval: xdr.ScVal.scvVoid() },
      }),
      sendTransaction: vi.fn().mockResolvedValue({
        status: 'PENDING',
        hash: 'failed-tx-hash-456',
      }),
      getTransaction: vi.fn().mockResolvedValue({
        status: rpc.Api.GetTransactionStatus.FAILED,
      }),
    } as unknown as rpc.Server;

    await expect(
      submitLiquidation(baseParams, signTransaction, server),
    ).rejects.toThrow(/Transaction failed on-chain/i);
  });
});
