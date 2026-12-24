import React from "react";
import { render as rtlRender, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import { Proposal, ProposalStatus } from "@/lib/multisig/types";
import { getProposalDetail, isSigner } from "@/lib/multisig/reads";
import { getStatusDisplay } from "@/lib/multisig/status";
import { verifyAuthEntryBinding } from "@/lib/multisig/binding";
import { ProposalDetail } from "../proposal-detail";

const wallet = vi.hoisted(() => ({
  address: null as string | null,
}));

vi.mock("@/lib/config", () => ({
  config: { multisigId: "test-contract", lendingId: "test-lending" },
  explorer: () => "#",
  accountExplorer: () => "#",
  txExplorer: () => "#",
}));

vi.mock("@/components/wallet", () => ({
  useWallet: () => ({ address: wallet.address }),
}));

vi.mock("@/lib/multisig/reads", () => ({
  getProposalDetail: vi.fn(),
  isSigner: vi.fn(),
}));

vi.mock("@/lib/multisig/actions", () => ({
  approveProposal: vi.fn(),
  revokeApproval: vi.fn(),
  expireProposal: vi.fn(),
  executeProposal: vi.fn(),
  batchExecuteProposals: vi.fn(),
  cancelProposal: vi.fn(),
}));

// Locale provider is required for next-intl messages and navigation links.
function render(ui: React.ReactElement, locale: "en" | "es" = "en") {
  return rtlRender(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "es" ? esMessages : enMessages}
    >
      {ui}
    </NextIntlClientProvider>,
  );
}

const baseProposal: Proposal = {
  id: 7,
  proposer: "GPROPOSER",
  action: "Set threshold",
  status: "Active",
  payloadHash: "a1b2c3",
  approvals: ["GAPPROVER"],
  signerSetHash: "a".repeat(64),
  expiresAtLedger: 200,
  threshold: 2,
  totalSigners: 3,
};

describe("ProposalDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    wallet.address = null;
    vi.mocked(getProposalDetail).mockResolvedValue(baseProposal);
    vi.mocked(isSigner).mockResolvedValue(false);
  });

  it("shows a loading state while the proposal is being read", () => {
    vi.mocked(getProposalDetail).mockReturnValue(new Promise(() => {}));

    render(<ProposalDetail id={7} />);

    expect(screen.getByText(/Loading multisig proposal #7/i)).toBeInTheDocument();
  });

  it("shows an error state when the read fails", async () => {
    vi.mocked(getProposalDetail).mockRejectedValue(new Error("RPC unavailable"));

    render(<ProposalDetail id={7} />);

    expect(await screen.findByText(/RPC unavailable/)).toBeInTheDocument();
    expect(screen.getByText(/Proposal #7 Not Found/i)).toBeInTheDocument();
  });

  it("renders executed badge", async () => {
    vi.mocked(getProposalDetail).mockResolvedValue({
      ...baseProposal,
      status: "Executed",
    });

    render(<ProposalDetail id={7} />);

    const badge = await screen.findByTestId("proposal-status-badge");
    expect(badge).toHaveTextContent("Executed");
  });

  it.each([
    ["Active", "Active"],
    ["Passed", "Passed"],
    ["Cancelled", "Cancelled"],
    ["Expired", "Expired"],
  ] as const)("renders %s badge from the status helper", async (status, expected) => {
    const proposal = { ...baseProposal, status };
    vi.mocked(getProposalDetail).mockResolvedValue(proposal);

    render(<ProposalDetail id={7} />);

    const badge = await screen.findByTestId("proposal-status-badge");
    expect(badge).toHaveTextContent(getStatusDisplay(proposal, undefined).displayText);
    expect(badge).toHaveTextContent(expected);
  });

  it("shows the signer set hash mismatch warning when binding verification fails", async () => {
    const bindingVerificationFailed = !verifyAuthEntryBinding(null, Buffer.alloc(32));
    expect(bindingVerificationFailed).toBe(true);

    vi.mocked(getProposalDetail).mockResolvedValue({
      ...baseProposal,
      signerSetChanged: bindingVerificationFailed,
      proposalSignerSetHash: "a".repeat(64),
      currentSignerSetHash: "b".repeat(64),
    });

    render(<ProposalDetail id={7} />);

    expect(await screen.findByTestId("signer-set-changed-warning")).toBeInTheDocument();
    expect(screen.getByText(/signer set changed; approvals invalid/i)).toBeInTheDocument();
  });

  it("shows approvals count against the threshold", async () => {
    render(<ProposalDetail id={7} />);

    expect(await screen.findByText(/1 \/ 2/)).toBeInTheDocument();
    expect(screen.getByText(/signers approved/i)).toBeInTheDocument();
  });

  it("lists the execution delay in the proposal summary", async () => {
    vi.mocked(getProposalDetail).mockResolvedValue({
      ...baseProposal,
      executionDelay: 12,
    });

    render(<ProposalDetail id={7} />);

    expect(await screen.findByText("12 ledgers")).toBeInTheDocument();
    expect(screen.getByText(enMessages.multisig.executionDelay)).toBeInTheDocument();
  });

  it("hides actions for non signer", async () => {
    wallet.address = "GNONSIGNER";
    vi.mocked(isSigner).mockResolvedValue(false);

    render(<ProposalDetail id={7} />);

    expect(await screen.findByTestId("unauthorized-signer-notice")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("btn-approve")).toBeDisabled();
      expect(screen.getByTestId("btn-execute")).toBeDisabled();
      expect(screen.getByTestId("btn-cancel")).toBeDisabled();
    });
  });

  it("keeps the /es prefix on the back link in Spanish", async () => {
    const { unmount } = render(<ProposalDetail id={7} />, "es");

    const backLink = await screen.findByRole("link", {
      name: esMessages.multisig.backToProposals,
    });
    expect(backLink).toHaveAttribute("href", "/es/multisig");
    unmount();

    render(<ProposalDetail id={7} />, "en");
    const enBackLink = await screen.findByRole("link", {
      name: enMessages.multisig.backToProposals,
    });
    expect(enBackLink).toHaveAttribute("href", "/multisig");
  });

  it("shows a status override badge when the helper reports an effective status", async () => {
    const expiredProposal: Proposal = {
      ...baseProposal,
      status: "Active" as ProposalStatus,
      effectiveStatus: "Expired",
    };
    vi.mocked(getProposalDetail).mockResolvedValue(expiredProposal);

    render(<ProposalDetail id={7} />);

    const badge = await screen.findByTestId("proposal-status-badge");
    expect(badge).toHaveTextContent("stored: Active · effective: Expired");
  });
});
