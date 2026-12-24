"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { getSiteUrl, REPO_URL } from "@/lib/site";

export function Footer() {
  const t = useTranslations("footer");
  const liveSiteUrl = getSiteUrl();

  return (
    <footer className="mx-auto max-w-6xl px-4 py-10 text-sm mut">
      <p>{t("notice")}</p>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <a href={REPO_URL} className="hover:text-white">{t("github")}</a>
        <a href="https://github.com/StellarLend/stellarlend-contracts" className="hover:text-white">{t("contracts")}</a>
        <a href={liveSiteUrl} className="hover:text-white">{t("liveSite")}</a>
      </p>
    </footer>
  );
}
