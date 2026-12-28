"use client";

import Link from "next/link";
import { usePreferences } from "@/components/providers/preferences-provider";
import { articlePath } from "@/lib/article-locale";

export function ArticleLink({
  slug,
  hasEnglish,
  ...props
}: Omit<React.ComponentProps<typeof Link>, "href" | "prefetch"> & {
  slug: string;
  hasEnglish?: boolean;
}) {
  const { locale } = usePreferences();
  const href =
    locale === "en" && hasEnglish === false
      ? `${articlePath(slug)}?original=1`
      : articlePath(slug, locale);
  return <Link {...props} href={href} prefetch={false} />;
}
