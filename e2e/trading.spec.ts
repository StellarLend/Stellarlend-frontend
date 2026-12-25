import { test, expect } from "@playwright/test";
import { connectFreighterViaPicker, setupFreighterMock, mockHorizonAccount } from "./fixtures/freighter";

const TEST_ADDRESS = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

test.describe("Demo Trading Flows", () => {
  test.beforeEach(async ({ context }) => {
    await context.clearCookies();
  });

  test("full demo trading flow: supply -> borrow within limit -> borrow over limit rejected -> repay -> withdraw -> reload persistence", async ({
    page,
  }) => {
    // Connect wallet first
    await setupFreighterMock(page, { status: "connected", address: TEST_ADDRESS });
    await mockHorizonAccount(page, { address: TEST_ADDRESS, funded: true });

    await page.goto("/markets");
    await connectFreighterViaPicker(page);
    await expect(page.getByText("GA5ZSEJY...K4KZVN")).toBeVisible();

    // 1. Select XLM (the only live market) from its row. Scope to the markets
    // table: the portfolio-risk table also has an XLM row once positions exist.
    const marketsTable = page.getByRole("table", { name: "Markets" });
    const xlmRow = marketsTable.locator("tr").filter({ hasText: "XLM" });
    await xlmRow.getByRole("button", { name: /^Trade/ }).click();

    // Scope every assertion to the trade panel: several role=status nodes exist
    // on the page (toasts, empty states), and errors use role=alert.
    const panel = page.getByRole("region", { name: "XLM" });
    await expect(panel.getByRole("heading", { name: "XLM" })).toBeVisible();

    // 2. Supply 100 XLM
    await panel.getByRole("tab", { name: "Supply", exact: true }).click();
    const amountInput = panel.getByRole("textbox", { name: /Amount in XLM/i });
    await amountInput.fill("100");
    await panel.getByRole("button", { name: "Confirm Supply" }).click();

    await expect(panel.getByRole("status")).toHaveText(
      /Supply of 100 XLM recorded \(demo ledger\)\./
    );

    // The XLM price comes from the market row, so the borrow amounts below do
    // not depend on a hard-coded price.
    const priceCell = xlmRow.locator("td").nth(2);
    const xlmPrice = Number((await priceCell.innerText()).replace(/[^0-9.]/g, ""));

    // 3. Read the remaining borrow capacity after the supply and borrow well
    //    below it (half of the capacity).
    await panel.getByRole("tab", { name: "Borrow", exact: true }).click();
    const capacityText = await page.getByTestId("portfolio-risk-borrow-capacity").innerText();
    const capacityUsd = Number(capacityText.replace(/[^0-9.]/g, ""));
    expect(capacityUsd).toBeGreaterThan(0);

    const withinLimitAmount = Math.floor(capacityUsd / 2 / xlmPrice);
    expect(withinLimitAmount).toBeGreaterThan(0);
    await amountInput.fill(String(withinLimitAmount));
    await panel.getByRole("button", { name: "Confirm Borrow" }).click();
    await expect(panel.getByRole("status")).toHaveText(
      new RegExp(
        `Borrow of ${withinLimitAmount} XLM recorded \\(demo ledger\\)\\.`
      )
    );

    // 4. Reject a borrow over the limit, derived from the shown borrow capacity.
    const overLimitAmount = Math.ceil(capacityUsd / xlmPrice) + 10;
    await amountInput.fill(String(overLimitAmount));
    await panel.getByRole("button", { name: "Confirm Borrow" }).click();
    await expect(
      panel.getByRole("alert").filter({ hasText: "Borrow exceeds your borrowing limit." })
    ).toHaveText("Borrow exceeds your borrowing limit. Supply more collateral.");

    // 5. Reject a repay larger than the borrowed amount.
    await panel.getByRole("tab", { name: "Repay", exact: true }).click();
    const overRepayAmount = withinLimitAmount + 1;
    await amountInput.fill(String(overRepayAmount));
    await panel.getByRole("button", { name: "Confirm Repay" }).click();
    await expect(
      panel.getByRole("alert").filter({ hasText: "Cannot repay more than borrowed." })
    ).toHaveText("Cannot repay more than borrowed.");

    // 6. Repay the borrowed amount.
    await amountInput.fill(String(withinLimitAmount));
    await panel.getByRole("button", { name: "Confirm Repay" }).click();
    await expect(panel.getByRole("status")).toHaveText(
      new RegExp(`Repay of ${withinLimitAmount} XLM recorded \\(demo ledger\\)\\.`)
    );

    // 7. Reject a withdrawal larger than the supplied amount.
    await panel.getByRole("tab", { name: "Withdraw", exact: true }).click();
    await amountInput.fill("1000");
    await panel.getByRole("button", { name: "Confirm Withdraw" }).click();
    await expect(
      panel.getByRole("alert").filter({ hasText: "Cannot withdraw more than supplied." })
    ).toHaveText("Cannot withdraw more than supplied.");

    // 8. Withdraw 40 XLM, leaving 60 XLM supplied.
    await amountInput.fill("40");
    await panel.getByRole("button", { name: "Confirm Withdraw" }).click();
    await expect(panel.getByRole("status")).toHaveText(
      /Withdraw of 40 XLM recorded \(demo ledger\)\./
    );

    // 9. The position row reflects the remaining supply.
    await expect(xlmRow).toContainText("+60");

    // 10. Positions persist across a reload (localStorage demo ledger). The
    // wallet auto-reconnects, so wait for the address before reading positions.
    await page.reload();
    await expect(page.getByText("GA5ZSEJY...K4KZVN")).toBeVisible();

    const xlmRowAfter = marketsTable.locator("tr").filter({ hasText: "XLM" });
    await expect(xlmRowAfter).toContainText("+60");
  });
});
