export type Version = {
  id: string;
  name: string;
  date: string;
};

export const versions: Version[] = [
  { id: "3", name: "spotlight", date: "dec 2026" },
  { id: "2", name: "smoke", date: "nov 2026" },
  { id: "1", name: "init", date: "oct 2026" },
];

export const latest = versions[0];

export function versionPath(v: Version) {
  return `/v${v.id}/`;
}
