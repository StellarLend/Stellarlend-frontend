import type { Proposal } from "@/lib/multisig/types";

export const proposals: Proposal[] = [
  {
    id: 1,
    proposer: "GTEST",
    action: "Set threshold",
    status: "Active",
    payloadHash: "",
    approvals: [],
    signerSetHash: "",
    expiresAtLedger: 130,
  },
  {
    id: 2,
    proposer: "GTEST",
    action: "Execute action",
    status: "Executed",
    payloadHash: "",
    approvals: [],
    signerSetHash: "",
    expiresAtLedger: 130,
  },
];