import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import { ProposalActions, BatchProposalActions } from "../proposal-actions";
import { Proposal } from "@/lib/multisig/types";
import { batchExecuteProposals } from "@/lib/multisig/actions";

const render = (ui: React.ReactElement, options?: any, locale = "en", messages: any = enMessages) =>
  rtlRender(ui, {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <NextIntlClientProvider locale={locale} messages={messages}>
        {children}
      </NextIntlClientProvider>
    ),
    ...options,
  });

// Mock wallet
vi.mock("@/components/wallet", () => ({
  useWallet: vi.fn(() => ({
    address: "GBSRKAMUOPCLSN75TJLM52HF55R6KOH7PMSA4XDNPXXNBDWBTLMPJEOI",
    connect: vi.fn(),
    disconnect: vi.fn(),
  })),
}));

// Mock reads & actions
vi.mock("@/lib/multisig/reads", () => ({
  isSigner: vi.fn().mockResolvedValue(true),
}));

vi.mock("@/lib/multisig/actions", () => ({
  approveProposal: vi.fn().mockResolvedValue({ txHash: "tx123", status: "confirmed" }),
  revokeApproval: vi.fn().mockResolvedValue({ txHash: "tx123", status: "confirmed" }),
  expireProposal: vi.fn().mockResolvedValue({ txHash: "tx123", status: "confirmed" }),
  executeProposal: vi.fn().mockResolvedValue({ txHash: "tx123", status: "confirmed" }),
  batchExecuteProposals: vi.fn().mockResolvedValue({
    txHash: "tx123",
    status: "confirmed",
    executedProposalIds: [1],
    skippedProposalIds: [],
  }),
  cancelProposal: vi.fn().mockResolvedValue({ txHash: "tx123", status: "confirmed" }),
}));

describe("ProposalActions Component", () => {
  const activeProposal: Proposal = {
    id: 1,
    proposer: "GBSRKAMUOPCLSN75TJLM52HF55R6KOH7PMSA4XDNPXXNBDWBTLMPJEOI",
    action: "Update LTV ratio for XLM market to 75%",
    status: "Active",
    payloadHash: "4a5b6c7d8e9f0123456789abcdef0123456789abcdef0123456789abcdef0123",
    approvals: [],
    signerSetHash: "0000000000000000000000000000000000000000000000000000000000000001",
    expiresAtLedger: 1250000,
    threshold: 2,
    totalSigners: 3,
  };

  const passedProposal: Proposal = {
    ...activeProposal,
    id: 2,
    status: "Passed",
    approvals: [
      "GBSRKAMUOPCLSN75TJLM52HF55R6KOH7PMSA4XDNPXXNBDWBTLMPJEOI",
      "GBSXPC5X665CKCIUMUHLAKVRQNYA5XCNIWV2Q3QVUNLIVL7IJIQWTSFG",
    ],
  };

  const executedProposal: Proposal = {
    ...activeProposal,
    id: 3,
    status: "Executed",
    approvals: ["GBSRKAMUOPCLSN75TJLM52HF55R6KOH7PMSA4XDNPXXNBDWBTLMPJEOI"],
  };

  const expiredProposal: Proposal = {
    ...activeProposal,
    id: 4,
    status: "Expired",
    approvals: [],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("disables all action buttons and shows notice for non-signers", async () => {
    render(<ProposalActions proposal={activeProposal} isSignerOverride={false} />);

    const approveBtn = screen.getByTestId("btn-approve");
    const executeBtn = screen.getByTestId("btn-execute");
    const cancelBtn = screen.getByTestId("btn-cancel");

    expect((approveBtn as HTMLButtonElement).disabled).toBe(true);
    expect((executeBtn as HTMLButtonElement).disabled).toBe(true);
    expect((cancelBtn as HTMLButtonElement).disabled).toBe(true);

    expect(screen.getByTestId("unauthorized-signer-notice")).toBeDefined();
  });

  it("enables Approve and Cancel for authorized signers on Active proposal", async () => {
    render(<ProposalActions proposal={activeProposal} isSignerOverride={true} />);

    const approveBtn = screen.getByTestId("btn-approve");
    const executeBtn = screen.getByTestId("btn-execute");
    const cancelBtn = screen.getByTestId("btn-cancel");

    expect((approveBtn as HTMLButtonElement).disabled).toBe(false);
    expect((executeBtn as HTMLButtonElement).disabled).toBe(true); // Cannot execute Active proposal
    expect((cancelBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it("disables Approve when connected wallet has already approved", async () => {
    const alreadyApprovedProposal: Proposal = {
      ...activeProposal,
      approvals: ["GBSRKAMUOPCLSN75TJLM52HF55R6KOH7PMSA4XDNPXXNBDWBTLMPJEOI"],
    };

    render(<ProposalActions proposal={alreadyApprovedProposal} isSignerOverride={true} />);

    const approveBtn = screen.getByTestId("btn-approve");
    expect((approveBtn as HTMLButtonElement).disabled).toBe(true);
    expect(approveBtn.textContent).toContain(enMessages.multisig.approvedCheck);
  });

  it("enables Execute and disables Approve on Passed proposal", async () => {
    render(<ProposalActions proposal={passedProposal} isSignerOverride={true} />);

    const approveBtn = screen.getByTestId("btn-approve");
    const executeBtn = screen.getByTestId("btn-execute");
    const cancelBtn = screen.getByTestId("btn-cancel");

    expect((approveBtn as HTMLButtonElement).disabled).toBe(true); // No approve on Passed
    expect((executeBtn as HTMLButtonElement).disabled).toBe(false); // Execute enabled
    expect((cancelBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it("only offers revoke to an authorized signer who approved", () => {
    const { rerender } = render(
      <ProposalActions proposal={activeProposal} isSignerOverride={true} />
    );
    expect(screen.queryByTestId("btn-revoke-approval")).toBeNull();

    rerender(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ProposalActions proposal={passedProposal} isSignerOverride={true} />
      </NextIntlClientProvider>
    );
    expect(screen.getByTestId("btn-revoke-approval")).toBeInTheDocument();
  });

  it("offers expiry only after the current ledger passes the expiry ledger", () => {
    const { rerender } = render(
      <ProposalActions
        proposal={{ ...activeProposal, currentLedger: activeProposal.expiresAtLedger }}
        isSignerOverride={true}
      />
    );
    expect(screen.queryByTestId("btn-expire-proposal")).toBeNull();

    rerender(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <ProposalActions
          proposal={{ ...activeProposal, currentLedger: activeProposal.expiresAtLedger + 1 }}
          isSignerOverride={true}
        />
      </NextIntlClientProvider>
    );
    expect(screen.getByTestId("btn-expire-proposal")).toBeInTheDocument();
  });

  it("disables execution and shows a ledger countdown while timelocked", () => {
    render(
      <ProposalActions
        proposal={{
          ...passedProposal,
          executableAt: 1250010,
          currentLedger: 1250000,
        }}
        isSignerOverride={true}
      />
    );

    expect(screen.getByTestId("btn-execute")).toBeDisabled();
    expect(screen.getByTestId("execution-delay-countdown")).toHaveTextContent("10 ledgers");
  });

  it("disables Approve, Execute, and Cancel on Executed proposal", async () => {
    render(<ProposalActions proposal={executedProposal} isSignerOverride={true} />);

    expect((screen.getByTestId("btn-approve") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("btn-execute") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("btn-cancel") as HTMLButtonElement).disabled).toBe(true);
  });

  it("disables Approve on Expired proposal", async () => {
    render(<ProposalActions proposal={expiredProposal} isSignerOverride={true} />);

    expect((screen.getByTestId("btn-approve") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("btn-execute") as HTMLButtonElement).disabled).toBe(true);
  });

  it("opens confirmation modal and displays decoded action details", async () => {
    render(<ProposalActions proposal={activeProposal} isSignerOverride={true} />);

    const approveBtn = screen.getByTestId("btn-approve");
    fireEvent.click(approveBtn);

    expect(screen.getByTestId("action-confirmation-modal")).toBeDefined();
    expect(screen.getByText(
      enMessages.multisig.confirmActionTitle.replace("{action}", "approve").replace("{id}", "1"),
    )).toBeDefined();
    expect(screen.getByText(enMessages.multisig.domainBoundSecurity)).toBeDefined();

    // Cancel modal
    const cancelModalBtn = screen.getByTestId("btn-modal-cancel");
    fireEvent.click(cancelModalBtn);

    expect(screen.queryByTestId("action-confirmation-modal")).toBeNull();
  });

  it("ProposalActions shows Spanish approve button", () => {
    render(<ProposalActions proposal={activeProposal} isSignerOverride={true} />, undefined, "es", esMessages);
    expect(screen.getByRole("button", { name: esMessages.multisig.approve })).toBeDefined();
    expect(screen.getByTestId("btn-approve").getAttribute("title")).toBe(
      esMessages.multisig.actions.titles.approve,
    );
  });

  it("re-renders the status message when the locale changes", async () => {
    const ui = (locale: string, messages: typeof enMessages) => (
      <NextIntlClientProvider locale={locale} messages={messages}>
        <ProposalActions proposal={activeProposal} isSignerOverride={true} />
      </NextIntlClientProvider>
    );
    const { rerender } = rtlRender(ui("en", enMessages));

    fireEvent.click(screen.getByTestId("btn-approve"));
    fireEvent.click(screen.getByTestId("btn-modal-confirm"));
    await waitFor(() => {
      expect(screen.getByTestId("status-message").textContent).toContain(
        enMessages.multisig.actions.status.approved,
      );
    });

    rerender(ui("es", esMessages));
    expect(screen.getByTestId("status-message").textContent).toContain(
      esMessages.multisig.actions.status.approved,
    );
  });

  it("shows skipped proposal IDs after batch execution", async () => {
    vi.mocked(batchExecuteProposals).mockResolvedValueOnce({
      txHash: "tx123",
      status: "confirmed",
      executedProposalIds: [1],
      skippedProposalIds: [2],
    });
    render(<BatchProposalActions proposals={passedList.slice(0, 2)} isSignerOverride={true} />);

    fireEvent.click(screen.getByTestId("checkbox-proposal-1"));
    fireEvent.click(screen.getByTestId("checkbox-proposal-2"));
    fireEvent.click(screen.getByTestId("btn-batch-execute-open"));
    fireEvent.click(screen.getByTestId("btn-batch-modal-confirm"));

    expect(await screen.findByTestId("batch-skipped-proposals")).toHaveTextContent("#2");
  });
});

describe("BatchProposalActions Component", () => {
  const passedList: Proposal[] = Array.from({ length: 35 }, (_, i) => ({
    id: i + 1,
    proposer: "GBSRKAMUOPCLSN75TJLM52HF55R6KOH7PMSA4XDNPXXNBDWBTLMPJEOI",
    action: `Action ${i + 1}`,
    status: "Passed",
    payloadHash: "4a5b6c7d8e9f" + String(i).padStart(52, "0"),
    approvals: ["GBSRKAMUOPCLSN75TJLM52HF55R6KOH7PMSA4XDNPXXNBDWBTLMPJEOI"],
    signerSetHash: "0000000000000000000000000000000000000000000000000000000000000001",
    expiresAtLedger: 1250000,
    threshold: 2,
    totalSigners: 3,
  }));

  it("renders Passed proposals and toggles selection", async () => {
    render(<BatchProposalActions proposals={passedList.slice(0, 3)} isSignerOverride={true} />);

    const checkbox1 = screen.getByTestId("checkbox-proposal-1");
    const checkbox2 = screen.getByTestId("checkbox-proposal-2");
    const executeBtn = screen.getByTestId("btn-batch-execute-open");

    expect((executeBtn as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(checkbox1);
    expect((executeBtn as HTMLButtonElement).disabled).toBe(false);
    expect(executeBtn.textContent).toContain(enMessages.multisig.executeSelected.replace("{count}", "1"));

    fireEvent.click(checkbox2);
    expect(executeBtn.textContent).toContain(enMessages.multisig.executeSelected.replace("{count}", "2"));
  });

  it("enforces batch limit of maximum 32 proposals in UI", async () => {
    render(<BatchProposalActions proposals={passedList} isSignerOverride={true} />);

    // Select 32 proposals
    for (let i = 1; i <= 32; i++) {
      const cb = screen.getByTestId(`checkbox-proposal-${i}`);
      fireEvent.click(cb);
    }

    const executeBtn = screen.getByTestId("btn-batch-execute-open");
    expect(executeBtn.textContent).toContain(enMessages.multisig.executeSelected.replace("{count}", "32"));

    // 33rd checkbox should be disabled
    const cb33 = screen.getByTestId("checkbox-proposal-33");
    expect((cb33 as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByTestId("batch-limit-warning")).toBeDefined();
  });
});
