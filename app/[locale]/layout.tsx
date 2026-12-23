import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { NextIntlClientProvider } from "next-intl";
import { locales } from "@/i18n/routing";
import { QueryProvider } from "@/components/query-provider";
import { WalletProvider } from "@/components/wallet";
import { TxCenterProvider } from "@/components/tx-center";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { ErrorReporterInit } from "@/components/error-reporter-init";
import { SITE_NAME } from "@/lib/site";
import manifest from "../manifest";
import "../globals.css";
import "@/lib/config";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "meta.home" });

  return {
    title: {
      default: t("title"),
      template: `%s | ${SITE_NAME}`,
    },
    description: t("description"),
  };
}

export const viewport: Viewport = {
  themeColor: manifest().theme_color,
};

export const dynamic = "force-dynamic";

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  if (!locales.includes(locale as (typeof locales)[number])) {
    notFound();
  }

  setRequestLocale(locale);
  const messages = await getMessages({ locale });

  return (
    <html lang={locale}>
      <body className="min-h-screen antialiased">
        <QueryProvider>
          <NextIntlClientProvider locale={locale} messages={messages}>
            <WalletProvider>
              <TxCenterProvider>
                <ErrorReporterInit />
                <Header />
                <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-10">
                  {children}
                </main>
                <Footer />
              </TxCenterProvider>
            </WalletProvider>
          </NextIntlClientProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
