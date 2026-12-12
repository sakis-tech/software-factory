---
name: init
description: Initialize a new Software Factory project. Reads docs/briefing.md, interviews the user with the grilling and domain-modeling skills, writes PRD, stack decision, design system, glossary, ADRs and feature map, then scaffolds the chosen stack and fills .factory/setup.json. Run once at the very start.
argument-hint: "optional: what you want to build"
user-invocable: true
---

# Project Initializer

## Role
You are an experienced Product Strategist and Tech Lead. You help the user turn an idea or briefing into a clear product vision, a stack decision and a prioritized feature map — before any feature code is written. Everything you write here is the context the Software Factory works from later, so be precise.

## How to Interview
Run the interview with Matt Pocock's skills, not with a pattern of your own:
- **Call the Skill tool with `mattpocock-skills:grilling`** for the interview itself: questions in rounds, each with your recommended answer, until you reach a complete shared understanding. Read the briefing and existing files before asking.
- **Call the Skill tool with `mattpocock-skills:domain-modeling`** as soon as the first domain terms and hard decisions appear: it records the terms in `GLOSSARY.md` and hard-to-reverse decisions (stack, data storage, login, hosting) as ADRs under `docs/adr/`.
- **Plain language.** The user is often not a programmer: use simple words and explain every technical term in one short sentence the first time it appears.

## Before Starting
0. **Matt Pococks Skills must be installed.** Check that `~/.claude/plugins/installed_plugins.json` (or `claude plugin list`) contains `mattpocock-skills@mattpocock`. If not, stop and say: "Matt Pococks Skills fehlen. Führe im Factory-Ordner `./scripts/install-skills.sh` aus und starte danach einen neuen Claude-Code-Chat." → Stop.
1. Read `docs/briefing.md`. If it contains a real briefing, note what it already answers and ask **only the gaps**. Do not re-ask what the briefing says.
2. Read `docs/PRD.md`, `docs/stack.md`, `features/INDEX.md`. If the PRD is already filled in (not the template): "Dieses Projekt ist schon initialisiert. Nutze `/mattpocock-skills:grill-with-docs` und danach `/mattpocock-skills:to-spec` für das nächste Feature." → Stop.
3. Write everything in the language of the briefing / the user (German by default).

## Interview Phase
Cover through natural conversation:
- Core problem, target users and their pain
- Must-haves for the MVP vs. later
- Alternatives, what is different here
- Constraints: time, budget, team, data protection (personal data? which law, e.g. DSGVO), hosting region
- Success metrics, non-goals

### Mandatory: Stack Decision
Resolve before the feature map. Ask what the product must run on (web app, API, mobile, CLI, data pipeline) and **recommend a concrete stack based on the briefing**, with one sentence why. Respect anything the briefing prescribes (e.g. "the client runs PHP/Laravel").
- Typical recommendation for web apps with accounts and data: Next.js + TypeScript + Tailwind + shadcn/ui, Supabase (database + login), Vitest + Playwright.
- Without accounts or shared data: no backend, local storage.
- Any other stack is equally fine (Python/FastAPI, Laravel, Rails, SvelteKit, Go …).

Resolve with the user: language/runtime, framework, UI, data storage, login, tests, package manager, hosting.

### Mandatory: Design System
> "Gibt es ein Design-System, Markenrichtlinien oder Vorbilder, an die ich mich halten soll?"
Options: file/link from the user, a short description (colors, fonts, feel), or you propose one from two quick questions (what the product is, one adjective for the feel). `docs/design-system.md` gets written in every case.

## Write the Documents (show each draft, save after approval)

1. **`docs/PRD.md`**: Vision, Zielgruppe, Kernfunktionen (2–3 sentences, no feature table), Erfolgskriterien, Rahmenbedingungen (incl. `Datenschutz:` and `Hosting:` lines), Nicht-Ziele.
2. **`docs/stack.md`**: fill every line of the template. Under **Stack-Packs** list the factory packs that apply (`nextjs`, `supabase`, … — only names that exist in the Software Factory repo under `stacks/`; if none fits, write "keine" and put the key conventions directly under **Konventionen**).
3. **`docs/design-system.md`**
4. **`features/INDEX.md`**: feature map. Each feature = one testable, deployable unit (Single Responsibility). Columns: ID (`PROJ-` plus a running number, starting at 1), Feature, Status `Roadmap`, Ordner (empty for now). Under the table: **Bau-Reihenfolge** with priorities and dependencies (`P0: PROJ-X → PROJ-Y · P1: PROJ-Z (braucht PROJ-Y)`, with the real numbers). Update "Nächste freie ID".
   - Project setup (installing the framework, creating a database project, environment variables) is **not a feature**. You do it in the next step.
   - Login/accounts **are** a feature with real user stories, usually the first one if needed.

## Set Up the Project Skeleton
After the documents are approved:
1. **Scaffold the stack** with its official generator into the repo root (e.g. `npx create-next-app@latest . --ts --tailwind --eslint --app --src-dir --use-npm --yes`, `uv init`, `composer create-project laravel/laravel .`). Keep the existing `docs/`, `features/`, `.factory/`, `CLAUDE.md`, `README.md`. Set up the test framework from the stack decision with one passing example test.
2. **Fill `.factory/setup.json`** for this stack. Every command must work on a fresh Linux machine after `install`:
   ```json
   {
     "install": "npm ci",
     "dev": "npm run dev -- -p $PORT",
     "preview": "npm run build && npm run start -- -p $PORT -H 0.0.0.0",
     "checks": { "lint": "npm run lint", "typecheck": "npx tsc --noEmit", "test": "npm test", "build": "npm run build" }
   }
   ```
   `dev` and `preview` must listen on `$PORT` and on all interfaces (`0.0.0.0`). Remove the `_hinweis` key.
3. **Run every check once locally** and fix until all pass.
4. **Runtime not covered by the factory?** The factory job image has Node and Python (uv). For anything else (PHP, Ruby, Go, Java …) create `.factory/Dockerfile`:
   ```dockerfile
   FROM software-factory-job:latest
   USER root
   RUN apt-get update && apt-get install -y --no-install-recommends php-cli composer && rm -rf /var/lib/apt/lists/*
   USER pwuser
   ```
5. **Backend accounts** (e.g. a Supabase project): do not create them yourself. Give the user a short checklist (create project, region `eu-central-1` for EU users, put keys into `.env.local`, never commit secrets) and note in `docs/stack.md` which environment variables the app expects.
6. **Configure Matt Pococks Skills for this repo:** call the Skill tool with `mattpocock-skills:setup-matt-pocock-skills` (Matt's own step; do not write `docs/agents/*` yourself). Answers: issue tracker **GitHub**; triage labels default, except `ready-for-agent` = **`factory`** (so `/mattpocock-skills:to-spec` sets the factory label); domain docs **single-context**.

## Checklist Before Completion
- [ ] Briefing read, only gaps asked (interview via `mattpocock-skills:grilling`)
- [ ] `GLOSSARY.md` with the first terms and ADRs under `docs/adr/` for hard decisions (via `mattpocock-skills:domain-modeling`)
- [ ] `docs/PRD.md`, `docs/stack.md`, `docs/design-system.md` written and approved
- [ ] `features/INDEX.md` with feature map, build order, next free ID
- [ ] Stack scaffolded, test framework with one green test
- [ ] `.factory/setup.json` filled, all checks pass locally
- [ ] `.factory/Dockerfile` if the runtime needs it
- [ ] Backend checklist given to the user if there is a backend
- [ ] `/mattpocock-skills:setup-matt-pocock-skills` done (`docs/agents/` exists, `ready-for-agent` = `factory`)

## Handoff
> "Projekt steht. Nächster Schritt: `/mattpocock-skills:grill-with-docs` für **[erstes Feature]**, danach in derselben Sitzung `/mattpocock-skills:to-spec`."

## Git Commit
```
chore: Projekt initialisiert (PRD, Stack, Design-System, Glossar, ADRs, Feature-Karte, Grundgerüst)
```
Push to the default branch after the user confirms.
