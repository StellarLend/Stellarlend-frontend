"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { ConnectButton } from "@/components/wallet";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ProtocolStatusBanner } from "@/components/protocol-status";
import { NetworkBanner } from "@/components/network-banner";

export function Header() {
  const t = useTranslations("nav");
  const vestingHref = locale === "es" ? "/es/vesting" : "/vesting";
  const bridgeHref = locale === "es" ? "/es/bridge" : "/bridge";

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
        <Link href="/" className="shrink-0 text-lg font-bold">
          <span className="grad">{t("brand")}</span>Lend
        </Link>
        <nav
          aria-label="Main navigation"
          className="order-3 flex w-full min-w-0 items-center gap-4 overflow-x-auto whitespace-nowrap pb-1 text-xs mut sm:order-none sm:w-auto sm:flex-1 sm:justify-center sm:gap-5 sm:overflow-visible sm:pb-0 sm:text-sm"
        >
          <Link href={vestingHref} className="hover:text-white">{t("vesting")}</Link>
          <Link href={bridgeHref} className="hover:text-white">{t("bridge")}</Link>
          <Link href="/markets" className="hover:text-white">{t("markets")}</Link>
          <Link href="/history" className="hover:text-white">{t("history")}</Link>
          <Link href="/flash-loans" className="hover:text-white">{t("flashLoans")}</Link>
          <Link href="/liquidate" className="hover:text-white">{t("liquidate")}</Link>
          <Link href="/amm" className="hover:text-white">{t("amm")}</Link>
          <Link href="/governance" className="hover:text-white">{t("governance")}</Link>
          <Link href="/docs" className="hover:text-white">{t("docs")}</Link>
          <a href="https://github.com/StellarLend/Stellarlend-frontend" className="hidden hover:text-white sm:inline">
            {t("github")}
          </a>
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <LocaleSwitcher />
          <ConnectButton />
        </div>
      </div>
      <ProtocolStatusBanner />
    </header>
    </>
  );
}
