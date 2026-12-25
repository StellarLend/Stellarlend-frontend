"use client";

import { useCallback, useRef, useState } from "react";
import type { ReactNode } from "react";
import { SignReviewDialog } from "@/components/sign-review-dialog";
import type { ConfirmSignReview, SignReviewSummary } from "@/lib/sign-review";

type PendingReview = {
  summary: SignReviewSummary;
  resolve: (confirmed: boolean) => void;
};

/**
 * Promise-based pre-signature review.
 *
 * Pass `confirm` to a write helper and render `dialog` once in the caller:
 *
 *   const { confirm, dialog } = useSignReview();
 *   ...
 *   {dialog}
 */
export function useSignReview(): { confirm: ConfirmSignReview; dialog: ReactNode } {
  const [pending, setPending] = useState<PendingReview | null>(null);
  const pendingRef = useRef<PendingReview | null>(null);

  const confirm = useCallback<ConfirmSignReview>((summary) => {
    return new Promise<boolean>((resolve) => {
      const next = { summary, resolve };
      pendingRef.current = next;
      setPending(next);
    });
  }, []);

  const settle = useCallback((confirmed: boolean) => {
    const current = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    current?.resolve(confirmed);
  }, []);

  const dialog = pending ? (
    <SignReviewDialog
      summary={pending.summary}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  ) : null;

  return { confirm, dialog };
}
