import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { WalletProvider } from "@/components/wallet";
import { GovernanceView } from "@/components/governance-view";
import { config } from "@/lib/config";
import {
  AUDIT_PAGE_SIZE,
  createContractReader,
  getGovernanceSnapshot,
  getUpgradeSnapshot,
} from "@/lib/governance";
import { buildMetadata } from "@/lib/site";

export const revalidate = 60;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "meta.governance" });

  return buildMetadata({
    locale,
    path: "/governance",
    title: t("title"),
    description: t("description"),
  });
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ audit?: string }>;
}) {
  const { locale } = await params;
  const messages = await getMessages({ locale });
  const requested = Number((await searchParams)?.audit);
  const limit = Number.isInteger(requested) && requested > 0 ? Math.min(requested, 200) : AUDIT_PAGE_SIZE;
  const reader = config.lendingId ? createContractReader(config.lendingId) : null;
  const [snapshot, upgradeSnapshot] = reader
    ? await Promise.all([getGovernanceSnapshot(reader, limit), getUpgradeSnapshot(reader)])
    : [null, null];

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <WalletProvider>
        <Header />
        <main className="mx-auto max-w-6xl px-4 py-10">
          <GovernanceView
            snapshot={snapshot}
            upgradeSnapshot={upgradeSnapshot}
            auditLimit={limit}
            contractId={config.lendingId}
          />
        </main>
        <Footer />
      </WalletProvider>
    </NextIntlClientProvider>
  );
}
