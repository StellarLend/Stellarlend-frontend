import { ImageResponse } from "next/og";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { SITE_NAME } from "@/lib/site";

export const alt = SITE_NAME;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

type ImageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateImageMetadata({ params }: ImageProps) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "meta.home" });

  return [
    {
      id: "home",
      alt: t("title"),
      size,
      contentType,
    },
  ];
}

export default async function OpengraphImage({ params }: ImageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "meta.home" });
  const title = t("title");
  const description = t("description");

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px",
          background:
            "linear-gradient(135deg, #070b14 0%, #0f1b2d 55%, #12363d 100%)",
          color: "#f8fafc",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "16px",
            fontSize: "36px",
            fontWeight: 700,
            letterSpacing: "-0.02em",
            color: "#5eead4",
          }}
        >
          {SITE_NAME}
        </div>
        <div
          style={{
            display: "flex",
            fontSize: "68px",
            fontWeight: 700,
            lineHeight: 1.15,
            letterSpacing: "-0.03em",
            maxWidth: "980px",
          }}
        >
          {title}
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "24px",
          }}
        >
          <div
            style={{
              display: "flex",
              width: "88px",
              height: "8px",
              borderRadius: "9999px",
              background: "#5eead4",
            }}
          />
          <div
            style={{
              display: "flex",
              fontSize: "28px",
              lineHeight: 1.4,
              color: "#94a3b8",
              maxWidth: "980px",
            }}
          >
            {description}
          </div>
        </div>
      </div>
    ),
    size,
  );
}
