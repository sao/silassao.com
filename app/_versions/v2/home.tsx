import Image from "next/image";
import { WaterBackground } from "./water-background";
import { CompanyLogo } from "../../company-logo";

type Role = {
  company: string;
  title: string;
  years: string;
  href: string;
};

const work: Role[] = [
  { company: "Supabase", title: "Head of Design", years: "Currently", href: "https://supabase.com" },
  { company: "IBM", title: "Design Director, Data and AI", years: "2025 – 2026", href: "https://ibm.com" },
  { company: "DataStax", title: "Head of Product Experience", years: "2020 – 2025", href: "https://datastax.com" },
  { company: "New Relic", title: "Director of Product Design", years: "2019 – 2020", href: "https://newrelic.com" },
  { company: "Moovel", title: "Director of Product Design", years: "2018 – 2019", href: "https://moovelus.com" },
  { company: "Cloudability", title: "Lead Product Designer", years: "2017 – 2018", href: "https://cloudability.com" },
];

const socials = [
  { label: "X", href: "https://x.com/silassao" },
  { label: "LinkedIn", href: "https://www.linkedin.com/in/silassao/" },
  { label: "Instagram", href: "https://www.instagram.com/silassao/" },
  { label: "Substack", href: "https://userinference.substack.com/" },
];

const link =
  "text-bright underline decoration-stroke-strong underline-offset-4 transition-colors hover:decoration-bright";

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-4 text-sm text-faint">{children}</h2>;
}

export function V2Home() {
  return (
    <div data-surface="dark" className="min-h-screen bg-[#080808] text-content">
      <WaterBackground />
      <main className="relative max-w-[528px] p-6 sm:max-w-[576px] sm:p-12 md:max-w-[608px] md:p-16">
        <Image src="/logo.svg" alt="Silas Sao" width={120} height={40} className="mb-10 h-10 w-auto" />

        <div className="mb-10 space-y-4 text-base leading-relaxed text-content">
          <h1 className="text-base text-content">
            Hi, I&apos;m <span className="font-semibold text-bright">Silas Sao</span> 👋
          </h1>
          <p>
            Today, I&apos;m head of design at{" "}
            <a href="https://supabase.com" target="_blank" className={link}>Supabase</a>.
          </p>
          <p>
            Previously, I built and led design, content, and growth teams at{" "}
            <a href="https://datastax.com" target="_blank" className={link}>DataStax</a>. After 5
            years, I helped lead the company through an acquisition by{" "}
            <a href="https://ibm.com" target="_blank" className={link}>IBM</a>. At IBM, I was a
            design director for data and AI, working on agentic experiences and design systems.
          </p>
          <p>
            Before that, I led the design teams responsible for APM, infrastructure, traces, and
            logs at{" "}
            <a href="https://newrelic.com" target="_blank" className={link}>New Relic</a>.
          </p>
        </div>

        <div className="mb-16 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {socials.map((s) => (
            <a key={s.label} href={s.href} target="_blank" className={link}>
              {s.label}
            </a>
          ))}
        </div>

        <section className="mb-16">
          <SectionLabel>Work</SectionLabel>
          <ul className="space-y-1">
            {work.map((r) => (
              <li key={r.company} className="flex items-center gap-4 py-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black text-bright">
                  <CompanyLogo company={r.company} className="h-[18px] w-[18px]" />
                </span>
                <span className="flex flex-1 items-center justify-between gap-4">
                  <span className="flex flex-col">
                    <span className="text-sm text-bright">{r.company}</span>
                    <span className="text-sm text-muted">{r.title}</span>
                  </span>
                  <span className="shrink-0 font-mono text-xs text-muted">{r.years}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        <footer className="text-xs text-faint">© Silas Sao {new Date().getFullYear()}</footer>
      </main>
    </div>
  );
}
