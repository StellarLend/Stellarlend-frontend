import type { MetadataRoute } from "next";
import { defaultLocale, locales } from "@/i18n/routing";
import { getSiteUrl } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  const adminDisallow = locales.map((locale) =>
    locale === defaultLocale ? "/admin/" : `/${locale}/admin/`,
  );

  return {
    rules: {
      userAgent: "*",
      disallow: [...adminDisallow, "/api/"],
    },
    sitemap: `${getSiteUrl()}/sitemap.xml`,
  };
}
