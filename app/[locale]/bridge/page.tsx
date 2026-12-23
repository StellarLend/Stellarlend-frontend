import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations } from "next-intl/server";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { WalletProvider } from "@/components/wallet";
import { BridgeView } from "@/components/bridge-view";
import { config } from "@/lib/config";
import { createContractReader, getBridgeSnapshot } from "@/lib/bridge";
import { buildMetadata } from "@/lib/site";

export const revalidate = 60;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "meta.bridge" });

  return buildMetadata({
    locale,
    path: "/bridge",
    title: t("title"),
    description: t("description"),
  });
}

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const messages = await getMessages({ locale });
  const snapshot = config.bridgeId
    ? await getBridgeSnapshot(createContractReader(config.bridgeId))
    : null;

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <WalletProvider>
        <Header />
        <main className="mx-auto max-w-6xl px-4 py-10">
          <BridgeView snapshot={snapshot} contractId={config.bridgeId} />
        </main>
        <Footer />
      </WalletProvider>
    </NextIntlClientProvider>
  );
}
