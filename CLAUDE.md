# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Personal portfolio/bio website built with Next.js 16, React 19, TypeScript, Tailwind CSS 4, and Motion. Deployed as a static export on Cloudflare Pages (`wrangler.toml`, output `./out`).

## Commands

- **Dev server**: `npm run dev` (runs `next dev --webpack`)
- **Build**: `npm run build` (runs `next build --webpack`)
- **Lint**: `npm run lint` (runs `eslint`)

## Architecture

- **Next.js App Router** with static export (`output: 'export'` in `next.config.ts`)
- **Single source of content**: `app/content.ts` drives the current homepage, `/llms.txt` (`app/llms.txt/route.ts`), and JSON-LD `Person` metadata (`app/page.tsx`)
- **Versioned archive**: `app/versions.ts` lists shipped versions newest-first (`v3`, `v2`, `v1`). Older versions live self-contained under `app/_versions/vN/` and are mounted at `/vN/` with `robots: { index: false, follow: true }`; `app/page.tsx` renders the newest version and `app/version-switcher.tsx` lets visitors switch between them
- **Styling**: Tailwind CSS 4 via PostCSS, dark palette defined in `app/globals.css`, Inter loaded via `next/font/google`
- **Path alias**: `@/*` maps to project root
- **TypeScript**: Strict mode enabled

## Key Configuration

- Static export with trailing slashes enabled and image optimization disabled
- Webpack explicitly used instead of Turbopack
- ESLint 9 flat config with Next.js core-web-vitals and TypeScript rules
