import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import LiquidatePanel from "@/components/liquidate-panel";
import { buildMetadata } from "@/lib/site";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "meta.liquidate" });

  return buildMetadata({
    locale,
    path: "/liquidate",
    title: t("title"),
    description: t("description"),
  });
}

export default function Page() {
  return <LiquidatePanel />;
}
