import type { Metadata } from "next";
import { V3Home } from "../_versions/v3/home";
import { VersionSwitcher } from "../version-switcher";

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default function Page() {
  return (
    <>
      <V3Home />
      <VersionSwitcher current="3" />
    </>
  );
}
