import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { HomePage } from "@/components/home-page";
import { loadHomeInitialData } from "@/lib/home-data";
import { buildMetadata } from "@/lib/site";

// Read live protocol data per request; never fetch RPC at build time.
export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "meta.home" });

  return buildMetadata({
    locale,
    path: "/",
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
  setRequestLocale(locale);
  const { initialMetrics, initialSolvency } = await loadHomeInitialData();
  return <HomePage initialMetrics={initialMetrics} initialSolvency={initialSolvency} />;
}
