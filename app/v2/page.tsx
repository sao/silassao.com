import type { Metadata } from "next";
import { V2Home } from "../_versions/v2/home";
import { VersionSwitcher } from "../version-switcher";

// An archived version: viewable and shareable, but kept out of search results.
export const metadata: Metadata = {
  alternates: { canonical: "/" },
  robots: { index: false, follow: true },
};

export default function Page() {
  return (
    <>
      <V2Home />
      <VersionSwitcher current="2" />
    </>
  );
}
