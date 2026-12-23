import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";

const { fetchProtocol, readProtocolSolvency } = vi.hoisted(() => ({
  fetchProtocol: vi.fn(),
  readProtocolSolvency: vi.fn(),
}));

vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, fetchProtocol };
});

vi.mock("@/lib/solvency", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/solvency")>();
  return { ...actual, readProtocolSolvency };
});

import { HomePage } from "./home-page";

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      {ui}
    </NextIntlClientProvider>,
  );
}

const serializedMetrics = {
  totalSupply: "500000000000",
  totalBorrow: "125000000000",
  utilizationBps: "1250",
  ledger: 1234567,
};

const serializedSolvency = {
  metrics: {
    insuranceFund: "10000000",
    insuranceShareBps: "2500",
    badDebt: "0",
    totalSupply: "500000000000",
    coverageRatio: 1,
    coverageLabel: "Fully covered",
    insuranceFundDisplay: "$1.000000",
    badDebtDisplay: "$0.000000",
    insuranceShareDisplay: "25.00%",
  },
  writeOffs: [],
};

describe("HomePage", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("renders server-loaded protocol and solvency data without client fetches", () => {
    renderWithIntl(<HomePage initialMetrics={serializedMetrics} initialSolvency={serializedSolvency} />);

    expect(screen.getByTestId("protocol-stats-live")).toBeInTheDocument();
    expect(screen.getByText("50,000 XLM")).toBeInTheDocument();
    expect(screen.getByText("12.50%")).toBeInTheDocument();
    expect(screen.getByText("$1.000000")).toBeInTheDocument();
    expect(screen.getByText("25.00%")).toBeInTheDocument();
    expect(screen.queryByTestId("demo-data-badge")).toBeNull();
    expect(fetchProtocol).not.toHaveBeenCalled();
    expect(readProtocolSolvency).not.toHaveBeenCalled();
  });

  it("falls back to client loading when server props are null", async () => {
    fetchProtocol.mockReturnValue(new Promise(() => {}));
    readProtocolSolvency.mockResolvedValue({
      metrics: null,
      writeOffs: [],
    });

    renderWithIntl(<HomePage initialMetrics={null} initialSolvency={null} />);

    expect(screen.getByTestId("protocol-stats-loading")).toBeInTheDocument();
    await vi.waitFor(() => expect(readProtocolSolvency).toHaveBeenCalledTimes(1));
  });
});
