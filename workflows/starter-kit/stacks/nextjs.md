# Stack-Pack: Next.js (App Router) + Tailwind + shadcn/ui

Gilt, wenn `docs/stack.md` unter „Stack-Packs" `nextjs` nennt.

## Struktur
- Seiten und Layouts in `src/app/`, Route Handlers in `src/app/api/<name>/route.ts`
- Komponenten in `src/components/`, shadcn/ui-Bausteine in `src/components/ui/`
- Logik ohne UI in `src/lib/`, Hooks in `src/hooks/`
- Next.js ändert sich schnell: Liegt `AGENTS.md` oder `node_modules/next/dist/docs/` vor, dort nachlesen, bevor du neue APIs nutzt. Typen für Layouts/Seiten erzeugt `next typegen`.

## Oberfläche
- Für Standard-Elemente **immer shadcn/ui**. Erst `src/components/ui/` prüfen, fehlende mit `npx shadcn@latest add <name> --yes` installieren. Eigene Komponenten nur als Zusammensetzung aus shadcn-Bausteinen.
- Styling ausschließlich mit Tailwind, keine Inline-Styles, keine CSS-Module.
- Client-Komponenten (`"use client"`) nur, wo Interaktion oder Browser-APIs nötig sind.
- Browser-APIs (z. B. `localStorage`) erst im Browser lesen (Effect), nicht beim Server-Rendering.

## Backend in Next.js
- Eingaben in Route Handlers und Server Actions mit **Zod** prüfen.
- Auth-Prüfung in jedem geschützten Handler, nicht nur im Client.

## Tests
- Unit-/Integrationstests mit Vitest, direkt neben der Quelldatei (`*.test.ts`).
- E2E mit Playwright unter `tests/`, falls eingerichtet.
- **Betriebsverhalten im ausgelieferten Build prüfen, nicht nur im Dev-Server.** `next dev` und `next build` + `next start` verhalten sich an einigen Stellen verschieden: HTTP-Status (500, 503, 404), Weiterleitungen und Umschreiben (`NextResponse.rewrite`/`redirect`), Proxy bzw. Middleware und ihr Matcher, Header (`Retry-After`, Cache), Streaming und Vorab-Rendern. Verlangt ein Akzeptanzkriterium so etwas, prüft ein Browser- oder HTTP-Test es gegen den gebauten Stand. Gibt es dafür schon ein Playwright-Projekt (in `docs/stack.md` nachsehen, z. B. „produktiv“ oder „ausgeliefert“), kommt der Test dorthin; sonst richte eines ein (`webServer` mit Bau und Start, eigener Port, eigene Datenbank). Bei sakis-tech#9 kam die 500-Seite nur im Dev-Server mit 500, gebaut mit 200; bei sakis-tech#45 stand im Code, eine Seite antworte schon mit 500, geprüft war das nur im Entwicklungsmodus; bei sakis-tech#170 lief das Umschreiben auf die Wartungsseite nur im gebauten Stand in eine Schleife (500 statt 503), das fand erst die Abnahme.

## Befehle (Standard, siehe `.factory/setup.json`)
- install `npm ci` · dev `npm run dev -- -p $PORT` · preview `npm run build && npm run start -- -p $PORT -H 0.0.0.0`
- checks: `npm run lint`, `npx next typegen && npx tsc --noEmit`, `npm test`, `npm run build`
