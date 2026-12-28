import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { REPO_URL } from "@/lib/site";
import { Header } from "./header";

const mockUsePathname = vi.fn<() => string>();

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  usePathname: () => mockUsePathname(),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/components/wallet", () => ({
  ConnectButton: () => <button data-testid="connect-btn">Connect</button>,
  useWallet: () => ({ address: null, connected: false }),
}));

describe("Header", () => {
  beforeEach(() => {
    mockUsePathname.mockReset();
    mockUsePathname.mockReturnValue("/");
  });

  it("en links have no prefix", () => {
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <Header />
      </NextIntlClientProvider>,
    );

    const homeLink = screen.getByRole("link", { name: new RegExp(en.nav.brand) });
    expect(homeLink.getAttribute("href")).toBe("/");

    const marketsLink = screen.getByRole("link", { name: en.nav.markets });
    expect(marketsLink.getAttribute("href")).toBe("/markets");

    const historyLink = screen.getByRole("link", { name: en.nav.history });
    expect(historyLink.getAttribute("href")).toBe("/history");

    const flashLoansLink = screen.getByRole("link", { name: en.nav.flashLoans });
    expect(flashLoansLink.getAttribute("href")).toBe("/flash-loans");

    const ammLink = screen.getByRole("link", { name: en.nav.amm });
    expect(ammLink.getAttribute("href")).toBe("/amm");

    const governanceLink = screen.getByRole("link", { name: en.nav.governance });
    expect(governanceLink.getAttribute("href")).toBe("/governance");

    const multisigLink = screen.getByRole("link", { name: en.nav.multisig });
    expect(multisigLink.getAttribute("href")).toBe("/multisig");

    const docsLink = screen.getByRole("link", { name: en.nav.docs });
    expect(docsLink.getAttribute("href")).toBe("/docs");

    const githubLink = screen.getByRole("link", { name: en.nav.github });
    expect(githubLink.getAttribute("href")).toBe(REPO_URL);
  });

  it("es links have /es prefix", () => {
    render(
      <NextIntlClientProvider locale="es" messages={es}>
        <Header />
      </NextIntlClientProvider>,
    );

    const homeLink = screen.getByRole("link", { name: new RegExp(es.nav.brand) });
    expect(homeLink.getAttribute("href")).toBe("/es");

    const marketsLink = screen.getByRole("link", { name: es.nav.markets });
    expect(marketsLink.getAttribute("href")).toBe("/es/markets");

    const historyLink = screen.getByRole("link", { name: es.nav.history });
    expect(historyLink.getAttribute("href")).toBe("/es/history");

    const flashLoansLink = screen.getByRole("link", { name: es.nav.flashLoans });
    expect(flashLoansLink.getAttribute("href")).toBe("/es/flash-loans");

    const ammLink = screen.getByRole("link", { name: es.nav.amm });
    expect(ammLink.getAttribute("href")).toBe("/es/amm");

    const governanceLink = screen.getByRole("link", { name: es.nav.governance });
    expect(governanceLink.getAttribute("href")).toBe("/es/governance");

    const multisigLink = screen.getByRole("link", { name: es.nav.multisig });
    expect(multisigLink.getAttribute("href")).toBe("/es/multisig");

    const docsLink = screen.getByRole("link", { name: es.nav.docs });
    expect(docsLink.getAttribute("href")).toBe("/es/docs");

    const githubLink = screen.getByRole("link", { name: es.nav.github });
    expect(githubLink.getAttribute("href")).toBe(REPO_URL);
  });

  it("renders banner area and switcher without wallet provider crash", () => {
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <Header />
      </NextIntlClientProvider>,
    );

    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeTruthy();
    expect(screen.getByTestId("connect-btn")).toBeTruthy();
  });

  it("sets aria-current=page on the Multisig link for /es/multisig/3 and no other nav link", () => {
    mockUsePathname.mockReturnValue("/es/multisig/3");
    render(
      <NextIntlClientProvider locale="es" messages={es}>
        <Header />
      </NextIntlClientProvider>,
    );

    // The main nav (desktop) contains the authoritative aria-current attribute.
    const nav = screen.getByRole("navigation", { name: es.nav.mainNavigation });
    const multisigLink = within(nav).getByRole("link", { name: es.nav.multisig });
    expect(multisigLink).toHaveAttribute("aria-current", "page");
    expect(multisigLink.getAttribute("href")).toBe("/es/multisig");

    // Every other internal nav link must NOT be current.
    const allNavLinks = within(nav).getAllByRole("link");
    for (const link of allNavLinks) {
      if (link !== multisigLink) {
        expect(link).not.toHaveAttribute("aria-current", "page");
      }
    }
  });

  it("sets no aria-current on any nav link when on the home route", () => {
    mockUsePathname.mockReturnValue("/");
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <Header />
      </NextIntlClientProvider>,
    );

    const nav = screen.getByRole("navigation", { name: en.nav.mainNavigation });
    const allNavLinks = within(nav).getAllByRole("link");
    for (const link of allNavLinks) {
      expect(link).not.toHaveAttribute("aria-current", "page");
    }
  });

  it("renders the Multisig link with the Spanish label from es.json", () => {
    render(
      <NextIntlClientProvider locale="es" messages={es}>
        <Header />
      </NextIntlClientProvider>,
    );

    const multisigLink = screen.getByRole("link", { name: es.nav.multisig });
    expect(multisigLink).toBeTruthy();
    expect(multisigLink.getAttribute("href")).toBe("/es/multisig");
  });

  it("toggles the mobile menu, closes on Escape, and returns focus to the button", async () => {
    const user = userEvent.setup();
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <Header />
      </NextIntlClientProvider>,
    );

    const button = screen.getByRole("button", { name: en.nav.menu });
    expect(button).toHaveAttribute("aria-expanded", "false");
    const menuId = button.getAttribute("aria-controls");
    expect(menuId).toBeTruthy();

    button.focus();
    await user.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-expanded", "true");

    const menu = document.getElementById(menuId!);
    expect(menu).toBeTruthy();
    expect(within(menu!).getByRole("link", { name: en.nav.markets })).toHaveAttribute(
      "href",
      "/markets",
    );
    expect(within(menu!).getByRole("link", { name: en.nav.github })).toHaveAttribute(
      "href",
      "https://github.com/StellarLend/Stellarlend-frontend",
    );

    await user.keyboard("{Escape}");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveFocus();
    expect(menu).toHaveAttribute("hidden");
    expect(within(menu!).queryByRole("link", { name: en.nav.markets })).toBeNull();
  });

  it("closes the mobile menu on route change", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <NextIntlClientProvider locale="en" messages={en}>
        <Header />
      </NextIntlClientProvider>,
    );

    const button = screen.getByRole("button", { name: en.nav.menu });
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");

    mockUsePathname.mockReturnValue("/markets");
    rerender(
      <NextIntlClientProvider locale="en" messages={en}>
        <Header />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(button).toHaveAttribute("aria-expanded", "false");
    });
  });

  it("localizes the mobile menu button label", () => {
    render(
      <NextIntlClientProvider locale="es" messages={es}>
        <Header />
      </NextIntlClientProvider>,
    );

    expect(screen.getByRole("button", { name: es.nav.menu })).toBeTruthy();
  });
});
