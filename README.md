# BolNote

**Offline-first, mobile-first voice notebook for Indian Anganwadi workers and ASHAs logging child growth and ration visits for Poshan Tracker.**

- **Live Demo:** https://bolnote-pi.vercel.app/
- **Repository:** https://github.com/becominharshit/BolNote-by-Aaloo-Pratha

## Core Features

- **Multilingual Voice Capture (`हिंदी (HI)`, `मराठी (MR)`, `தமிழ் (TA)`, `ଓଡ଼ିଆ (OR)`):** Records spoken Hindi/Hinglish and regional visits (including Indian fractional expressions such as *saadhe aath* → `8.5`, *paune saat* → `6.75`, *bahattar* → `72`) using Gemini (`gemini-4-hydrogen` → `gemini-3.5-flash-lite`) with automatic 3.5s per-model timeouts and an instant local Hinglish fallback parser (`local_fallback`).
- **WHO 0–60m Growth Guardrails:** Automatically flags out-of-range weight (`< 1.5 kg` or `> 30.0 kg`) and height (`< 45.0 cm` or `> 125.0 cm`) readings with bilingual Hindi + English warnings before saving.
- **Duplicate-Mother Roster Detection:** Detects ambiguous child names in the centre roster (e.g., multiple children named *Aarav*) when mother's name is missing and prompts one-tap mother selection.
- **Offline Pending Sync Queue:** Works fully without network or API key—recordings and voice notes queue locally in `localStorage`, support **Fill Manually** with queued text/audio reference, and sync when online.
- **Poshan-Ordered 1-Tap Copy & CSV Export:** Formats **Aaj ki List** in exact Poshan Tracker column order (`Child Name`, `Mother Name`, `Age Group`, `Weight (kg)`, `Height (cm)`, `Ration Given`, `Recorded Time`, `WHO Check`) for instant copy or CSV download.

## Zero-Key Docker Compose Startup

BolNote boots cleanly with **no `.env` or API key required** (offline recording, local queueing, manual WHO guardrails, and Poshan CSV export all work out of the box):

```bash
docker compose up --build
```

Open http://localhost:3000.

To enable live Gemini cloud voice extraction, copy `.env.example` to `.env` and add your Google AI Studio key before starting:

```bash
cp .env.example .env
# Edit .env and set GEMINI_API_KEY=...
docker compose up --build
```

## Local Development

```bash
npm install
npm run dev            # Development server on http://localhost:3000
npm test               # Run unit tests (WHO guardrails, Poshan formatting, AI fallback)
npm run lint           # TypeScript type-check (tsc --noEmit)
npm run build          # Build React client (dist/) and Node server (dist-server/server.mjs)
npm start              # Run production server on http://localhost:3000
```
