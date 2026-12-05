import type { MetadataRoute } from "next";
import { site } from "./content";

export const dynamic = "force-static";

// Only the homepage: /v3/ points search engines at "/"; /v2/ and /v1/ are archived.
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${site.url}/` }];
}
