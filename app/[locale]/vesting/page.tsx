import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { VestingApp } from "@/components/vesting/vesting-app";
import { PageShell } from "@/components/page-shell";
import { buildMetadata } from "@/lib/site";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "meta.vesting" });

  return buildMetadata({
    locale,
    path: "/vesting",
    title: t("title"),
    description: t("description"),
  });
}

export default async function VestingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;

  return (
    <PageShell locale={locale}>
      <VestingApp />
    </PageShell>
  );
}
