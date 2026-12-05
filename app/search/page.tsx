"use client";

import dynamic from "next/dynamic";
import I18nProvider from "@/components/I18nProvider";

const SearchOverlay = dynamic(() => import("@/components/SearchOverlay"), {
  ssr: false,
  loading: () => <div className="h-dvh bg-transparent" />,
});

export default function SearchPage() {
  return (
    <I18nProvider>
      <SearchOverlay />
    </I18nProvider>
  );
}
