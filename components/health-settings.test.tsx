import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import enMessages from "@/messages/en.json";
import esMessages from "@/messages/es.json";
import {
  DEFAULT_THRESHOLDS,
  validateThresholds,
  type Thresholds,
} from "@/lib/health";
import type { NotificationPermissionState } from "@/hooks/use-health-monitor";
import { HealthSettings, type HealthSettingsProps } from "./health-settings";

afterEach(() => {
  cleanup();
});

type RenderOptions = {
  thresholds?: Thresholds;
  onSave?: HealthSettingsProps["onSave"];
  permission?: NotificationPermissionState;
  enabled?: boolean;
  enable?: () => void;
  disable?: () => void;
  locale?: "en" | "es";
  onError?: (error: Error) => void;
};

function renderHealthSettings(options: RenderOptions = {}) {
  const {
    thresholds = DEFAULT_THRESHOLDS,
    onSave = vi.fn((next: Thresholds) => validateThresholds(next)),
    permission = "default",
    enabled = false,
    enable = vi.fn(),
    disable = vi.fn(),
    locale = "en",
    onError,
  } = options;

  const messages = locale === "es" ? esMessages : enMessages;

  const utils = render(
    <NextIntlClientProvider
      locale={locale}
      messages={messages}
      onError={onError}
    >
      <HealthSettings
        thresholds={thresholds}
        onSave={onSave}
        notifications={{ permission, enabled, enable, disable }}
      />
    </NextIntlClientProvider>,
  );

  return { ...utils, onSave, enable, disable };
}

describe("HealthSettings", () => {
  describe("focus and dialog lifecycle", () => {
    it("opens with matching aria-controls/id, closes on Escape, and returns focus to trigger", async () => {
      const user = userEvent.setup();
      renderHealthSettings();

      const trigger = screen.getByRole("button", {
        name: "Health alert settings",
      });
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
      const popoverId = trigger.getAttribute("aria-controls");
      expect(popoverId).toBeTruthy();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      await user.click(trigger);

      expect(trigger).toHaveAttribute("aria-expanded", "true");
      const dialog = screen.getByRole("dialog", {
        name: "Health alert settings",
      });
      expect(dialog).toHaveAttribute("id", popoverId);

      // Escape closes the dialog and restores focus to the trigger button.
      await user.keyboard("{Escape}");
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    });

    it("closes when clicking the close button and returns focus to trigger", async () => {
      const user = userEvent.setup();
      renderHealthSettings();

      const trigger = screen.getByRole("button", {
        name: "Health alert settings",
      });
      await user.click(trigger);

      const closeButton = screen.getByRole("button", { name: "Close" });
      await user.click(closeButton);

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(document.activeElement).toBe(trigger);
    });

    it("closes when toggling the trigger a second time and keeps focus on trigger", async () => {
      const user = userEvent.setup();
      renderHealthSettings();

      const trigger = screen.getByRole("button", {
        name: "Health alert settings",
      });
      await user.click(trigger);
      expect(screen.getByRole("dialog")).toBeInTheDocument();

      await user.click(trigger);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(document.activeElement).toBe(trigger);
    });

    it("closes when clicking outside, but stays open when clicking inside", async () => {
      const user = userEvent.setup();
      renderHealthSettings();

      await user.click(
        screen.getByRole("button", { name: "Health alert settings" }),
      );
      const dialog = screen.getByRole("dialog");

      await user.click(dialog);
      expect(screen.getByRole("dialog")).toBeInTheDocument();

      await user.click(document.body);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("assigns distinct popover IDs when multiple instances are rendered", async () => {
      const user = userEvent.setup();
      render(
        <NextIntlClientProvider locale="en" messages={enMessages}>
          <div>
            <HealthSettings
              thresholds={DEFAULT_THRESHOLDS}
              onSave={() => null}
              notifications={{
                permission: "default",
                enabled: false,
                enable: vi.fn(),
                disable: vi.fn(),
              }}
            />
            <HealthSettings
              thresholds={DEFAULT_THRESHOLDS}
              onSave={() => null}
              notifications={{
                permission: "default",
                enabled: false,
                enable: vi.fn(),
                disable: vi.fn(),
              }}
            />
          </div>
        </NextIntlClientProvider>,
      );

      const triggers = screen.getAllByRole("button", {
        name: "Health alert settings",
      });
      expect(triggers).toHaveLength(2);
      const firstId = triggers[0].getAttribute("aria-controls");
      const secondId = triggers[1].getAttribute("aria-controls");
      expect(firstId).toBeTruthy();
      expect(secondId).toBeTruthy();
      expect(firstId).not.toBe(secondId);

      await user.click(triggers[0]);
      expect(screen.getByRole("dialog")).toHaveAttribute("id", firstId);
    });
  });

  describe("threshold validation and save flow", () => {
    it("shows the validation error alert when warning=1.2 and danger=1.5", async () => {
      const user = userEvent.setup();
      const onSave = vi.fn((next: Thresholds) => validateThresholds(next));
      renderHealthSettings({ onSave });

      await user.click(
        screen.getByRole("button", { name: "Health alert settings" }),
      );

      const warningInput = screen.getByLabelText("Warning below");
      const dangerInput = screen.getByLabelText("Danger below");

      await user.clear(warningInput);
      await user.type(warningInput, "1.2");
      await user.clear(dangerInput);
      await user.type(dangerInput, "1.5");
      await user.click(screen.getByRole("button", { name: "Save thresholds" }));

      const expectedError = validateThresholds({ warning: 1.2, danger: 1.5 });
      expect(expectedError).toBe(
        "The danger threshold must be lower than the warning threshold.",
      );
      expect(onSave).toHaveBeenCalledWith({ warning: 1.2, danger: 1.5 });
      expect(screen.getByRole("alert")).toHaveTextContent(expectedError!);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("rejects danger equal to warning", async () => {
      const user = userEvent.setup();
      const onSave = vi.fn((next: Thresholds) => validateThresholds(next));
      renderHealthSettings({ onSave });

      await user.click(
        screen.getByRole("button", { name: "Health alert settings" }),
      );

      const dangerInput = screen.getByLabelText("Danger below");
      await user.clear(dangerInput);
      await user.type(dangerInput, "1.5");
      await user.click(screen.getByRole("button", { name: "Save thresholds" }));

      expect(screen.getByRole("alert")).toHaveTextContent(
        "The danger threshold must be lower than the warning threshold.",
      );
    });

    it("rejects danger <= 1 and empty input coerced to 0", async () => {
      const user = userEvent.setup();
      const onSave = vi.fn((next: Thresholds) => validateThresholds(next));
      renderHealthSettings({ onSave });

      await user.click(
        screen.getByRole("button", { name: "Health alert settings" }),
      );

      const dangerInput = screen.getByLabelText("Danger below");
      await user.clear(dangerInput);
      await user.click(screen.getByRole("button", { name: "Save thresholds" }));

      expect(onSave).toHaveBeenCalledWith({
        warning: DEFAULT_THRESHOLDS.warning,
        danger: 0,
      });
      expect(screen.getByRole("alert")).toHaveTextContent(
        "The danger threshold must be above 1.",
      );
    });

    it("calls onSave with numeric values and shows success feedback on valid save", async () => {
      const user = userEvent.setup();
      const onSave = vi.fn(() => null);
      renderHealthSettings({ onSave });

      await user.click(
        screen.getByRole("button", { name: "Health alert settings" }),
      );

      const warningInput = screen.getByLabelText("Warning below");
      const dangerInput = screen.getByLabelText("Danger below");

      await user.clear(warningInput);
      await user.type(warningInput, "1.8");
      await user.clear(dangerInput);
      await user.type(dangerInput, "1.3");
      await user.click(screen.getByRole("button", { name: "Save thresholds" }));

      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onSave).toHaveBeenCalledWith({ warning: 1.8, danger: 1.3 });
      expect(screen.getByRole("status")).toHaveTextContent("Saved.");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("replaces previous success status with an error alert when a subsequent save fails", async () => {
      const user = userEvent.setup();
      const onSave = vi
        .fn<HealthSettingsProps["onSave"]>()
        .mockReturnValueOnce(null)
        .mockReturnValueOnce("Thresholds must be finite numbers.");
      renderHealthSettings({ onSave });

      await user.click(
        screen.getByRole("button", { name: "Health alert settings" }),
      );

      const saveButton = screen.getByRole("button", { name: "Save thresholds" });
      await user.click(saveButton);
      expect(screen.getByRole("status")).toHaveTextContent("Saved.");

      await user.click(saveButton);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Thresholds must be finite numbers.",
      );
    });

    it("syncs input values when thresholds prop changes", async () => {
      const user = userEvent.setup();
      const { rerender } = renderHealthSettings({
        thresholds: { warning: 1.5, danger: 1.2 },
      });

      await user.click(
        screen.getByRole("button", { name: "Health alert settings" }),
      );
      expect(screen.getByLabelText("Warning below")).toHaveValue(1.5);
      expect(screen.getByLabelText("Danger below")).toHaveValue(1.2);

      rerender(
        <NextIntlClientProvider locale="en" messages={enMessages}>
          <HealthSettings
            thresholds={{ warning: 2.0, danger: 1.4 }}
            onSave={() => null}
            notifications={{
              permission: "default",
              enabled: false,
              enable: vi.fn(),
              disable: vi.fn(),
            }}
          />
        </NextIntlClientProvider>,
      );

      expect(screen.getByLabelText("Warning below")).toHaveValue(2);
      expect(screen.getByLabelText("Danger below")).toHaveValue(1.4);
    });
  });

  describe("notification permission states", () => {
    it("hides the notify toggle and explains when permission is denied", async () => {
      const user = userEvent.setup();
      renderHealthSettings({ permission: "denied" });

      await user.click(
        screen.getByRole("button", { name: "Health alert settings" }),
      );

      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(
        screen.getByText(
          "Notifications are blocked in your browser settings, so alerts are unavailable.",
        ),
      ).toBeInTheDocument();
    });

    it("hides the notify toggle and explains when notifications are unsupported", async () => {
      const user = userEvent.setup();
      renderHealthSettings({ permission: "unsupported" });

      await user.click(
        screen.getByRole("button", { name: "Health alert settings" }),
      );

      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(
        screen.getByText("Browser notifications are not supported here."),
      ).toBeInTheDocument();
    });

    it("calls enable when toggling on with default permission", async () => {
      const user = userEvent.setup();
      const enable = vi.fn();
      const disable = vi.fn();
      renderHealthSettings({
        permission: "default",
        enabled: false,
        enable,
        disable,
      });

      await user.click(
        screen.getByRole("button", { name: "Health alert settings" }),
      );

      const checkbox = screen.getByRole("checkbox", {
        name: "Notify me when my health factor gets worse",
      });
      expect(checkbox).not.toBeChecked();

      await user.click(checkbox);
      expect(enable).toHaveBeenCalledTimes(1);
      expect(disable).not.toHaveBeenCalled();
    });

    it("calls disable when toggling off with granted permission and enabled notifications", async () => {
      const user = userEvent.setup();
      const enable = vi.fn();
      const disable = vi.fn();
      renderHealthSettings({
        permission: "granted",
        enabled: true,
        enable,
        disable,
      });

      await user.click(
        screen.getByRole("button", { name: "Health alert settings" }),
      );

      const checkbox = screen.getByRole("checkbox", {
        name: "Notify me when my health factor gets worse",
      });
      expect(checkbox).toBeChecked();

      await user.click(checkbox);
      expect(disable).toHaveBeenCalledTimes(1);
      expect(enable).not.toHaveBeenCalled();
    });
  });

  describe("localization (es)", () => {
    it("renders all states in Spanish without missing-message errors or warnings", async () => {
      const user = userEvent.setup();
      const intlErrors: Error[] = [];
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const consoleWarnSpy = vi
        .spyOn(console, "warn")
        .mockImplementation(() => {});

      try {
        renderHealthSettings({
          locale: "es",
          permission: "default",
          onSave: () => null,
          onError: (err) => intlErrors.push(err),
        });

        await user.click(
          screen.getByRole("button", {
            name: esMessages.market.healthStatus.settingsLabel,
          }),
        );

        expect(
          screen.getByRole("dialog", {
            name: esMessages.market.healthStatus.settingsTitle,
          }),
        ).toBeInTheDocument();
        expect(
          screen.getByLabelText(esMessages.market.healthStatus.warningBelow),
        ).toBeInTheDocument();
        expect(
          screen.getByLabelText(esMessages.market.healthStatus.dangerBelow),
        ).toBeInTheDocument();
        expect(
          screen.getByRole("checkbox", {
            name: esMessages.market.healthStatus.notifyToggle,
          }),
        ).toBeInTheDocument();

        await user.click(
          screen.getByRole("button", {
            name: esMessages.market.healthStatus.saveThresholds,
          }),
        );
        expect(screen.getByRole("status")).toHaveTextContent(
          esMessages.market.healthStatus.saved,
        );

        await user.click(
          screen.getByRole("button", {
            name: esMessages.market.healthStatus.close,
          }),
        );
        cleanup();

        renderHealthSettings({
          locale: "es",
          permission: "denied",
          onError: (err) => intlErrors.push(err),
        });
        await user.click(
          screen.getByRole("button", {
            name: esMessages.market.healthStatus.settingsLabel,
          }),
        );
        expect(
          screen.getByText(
            esMessages.market.healthStatus.notificationsDenied,
          ),
        ).toBeInTheDocument();
        cleanup();

        renderHealthSettings({
          locale: "es",
          permission: "unsupported",
          onError: (err) => intlErrors.push(err),
        });
        await user.click(
          screen.getByRole("button", {
            name: esMessages.market.healthStatus.settingsLabel,
          }),
        );
        expect(
          screen.getByText(
            esMessages.market.healthStatus.notificationsUnsupported,
          ),
        ).toBeInTheDocument();

        expect(intlErrors).toEqual([]);
        expect(consoleErrorSpy).not.toHaveBeenCalled();
        expect(consoleWarnSpy).not.toHaveBeenCalled();
      } finally {
        consoleErrorSpy.mockRestore();
        consoleWarnSpy.mockRestore();
      }
    });
  });
});
