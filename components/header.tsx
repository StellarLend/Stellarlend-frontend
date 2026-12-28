"use client";

import React from "react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ConnectButton } from "@/components/wallet";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { MobileNav, type NavLink } from "@/components/mobile-nav";
import { ProtocolStatusBanner } from "@/components/protocol-status";
import { NetworkBanner } from "@/components/network-banner";
import { REPO_URL } from "@/lib/site";

export function Header() {
  const locale = useLocale();
  const t = useTranslations("nav");
  const pathname = usePathname() ?? "/";

  // Strip the /es locale prefix to get the bare path for active-link matching.
  const barePath = pathname.replace(/^\/es(?=\/|$)/, "") || "/";

  const prefix = locale === "es" ? "/es" : "";
  const links: NavLink[] = [
    { key: "markets", href: `${prefix}/markets`, label: t("markets") },
    { key: "history", href: `${prefix}/history`, label: t("history") },
    { key: "flashLoans", href: `${prefix}/flash-loans`, label: t("flashLoans") },
    { key: "liquidate", href: `${prefix}/liquidate`, label: t("liquidate") },
    { key: "amm", href: `${prefix}/amm`, label: t("amm") },
    { key: "governance", href: `${prefix}/governance`, label: t("governance") },
    { key: "multisig", href: `${prefix}/multisig`, label: t("multisig") },
    { key: "docs", href: `${prefix}/docs`, label: t("docs") },
    {
      key: "github",
      href: REPO_URL,
      label: t("github"),
      external: true,
    },
  ];

  /**
   * Returns true when the given link's bare path matches the current route.
   * Nested routes are matched by prefix so /multisig/12 activates Multisig.
   * External links (GitHub) are never active.
   */
  function isActive(link: NavLink): boolean {
    if (link.external) return false;
    // Strip the locale prefix from the link href the same way we strip it
    // from the current pathname so both sides are always locale-neutral.
    const linkBare = link.href.replace(/^\/es(?=\/|$)/, "") || "/";
    return barePath === linkBare || barePath.startsWith(`${linkBare}/`);
  }

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[var(--bg)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--fg)] focus:outline-2 focus:outline-offset-2 focus:outline-[var(--acc)]"
      >
        {t("skipToContent")}
      </a>
      <NetworkBanner />
      <header className="sticky top-0 z-10 border-b border-[var(--line)] bg-[var(--bg)]/85 backdrop-blur">

      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-2 px-4 py-3 sm:flex-nowrap sm:justify-between sm:gap-4">
        <Link href={prefix || "/"} className="shrink-0 text-lg font-bold">
          <span className="grad">{t("brand")}</span>Lend
        </Link>
        <nav
          aria-label={t("mainNavigation")}
          className="hidden w-full min-w-0 items-center gap-4 overflow-x-auto whitespace-nowrap pb-1 text-xs mut sm:order-none sm:flex sm:w-auto sm:flex-1 sm:justify-center sm:gap-5 sm:overflow-visible sm:pb-0 sm:text-sm"
        >
          {links.map((link) =>
            link.external ? (
              <a key={link.key} href={link.href} className="hidden hover:text-white sm:inline">
                {link.label}
              </a>
            ) : (
              <Link
                key={link.key}
                href={link.href}
                aria-current={isActive(link) ? "page" : undefined}
                className={`hover:text-white${isActive(link) ? " text-[var(--acc)] font-semibold" : ""}`}
              >
                {link.label}
              </Link>
            ),
          )}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <MobileNav links={links} />
          <LocaleSwitcher />
          <ConnectButton />
        </div>
      </div>
      <ProtocolStatusBanner />
    </header>
    </>
  );
}
