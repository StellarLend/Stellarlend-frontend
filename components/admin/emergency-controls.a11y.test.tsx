import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect as vitestExpect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { NextIntlClientProvider } from 'next-intl';
import { EmergencyControls } from './emergency-controls';
import * as adminLib from '@/lib/admin';
import messages from '@/messages/en.json';

vi.mock('@/components/wallet', () => ({
  useWallet: () => ({ address: 'GADMIN1111111111111111111111111111111111111111111111111111', connected: true }),
}));

vi.mock('next-intl', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next-intl')>();
  return {
    ...actual,
    useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  };
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const expect = vitestExpect as any;

const ADMIN_ADDR = 'GADMIN1111111111111111111111111111111111111111111111111111';
const GUARDIAN_ADDR = 'GGUARDIAN1111111111111111111111111111111111111111111111111';

beforeEach(() => {
  vi.spyOn(adminLib, 'getAdmin').mockResolvedValue(ADMIN_ADDR);
  vi.spyOn(adminLib, 'getGuardian').mockResolvedValue(GUARDIAN_ADDR);
  vi.spyOn(adminLib, 'getContractEmergencyData').mockResolvedValue({
    emergencyState: 'Normal',
    pauseStates: {
      All: { paused: false },
      Deposit: { paused: false },
      Withdraw: { paused: false },
      Borrow: { paused: false },
      Repay: { paused: false },
      Liquidation: { paused: false },
      FlashLoan: { paused: false },
    },
  });
});

function renderEmergencyControls() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <EmergencyControls
        initialAdmin={ADMIN_ADDR}
        initialGuardian={GUARDIAN_ADDR}
        connectedAddress={ADMIN_ADDR}
        customRpcServer={
          {
            getLatestLedger: vi.fn().mockResolvedValue({ sequence: 1000 }),
          } as any
        }
      />
    </NextIntlClientProvider>,
  );
}

describe('EmergencyControls accessibility (vitest-axe)', () => {
  it('has no accessibility violations on the controls form', async () => {
    const { container } = renderEmergencyControls();
    await waitFor(() => {
      expect(screen.getByText(messages.adminEmergency.pauseControlsTitle)).toBeInTheDocument();
    });

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('has no accessibility violations with the confirmation dialog open', async () => {
    const user = userEvent.setup();
    const { container } = renderEmergencyControls();
    await waitFor(() => {
      expect(screen.getByText(messages.adminEmergency.pauseControlsTitle)).toBeInTheDocument();
    });

    await user.click(
      screen.getByRole('button', { name: messages.adminEmergency.executePauseBtn }),
    );

    const dialog = screen.getByRole('dialog', { name: messages.adminEmergency.modalConfirmTitle });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByLabelText(/PAUSE ALL/)).toBeInTheDocument();

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});
