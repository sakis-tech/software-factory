# Welcher Test für was

Gilt für neue und geänderte Tests; alte Tests baust du dafür nicht um. Steht in `docs/stack.md` eine genauere Fassung, geht sie vor.

- **Ohne Browser** (Unit- oder Integrationstest) ist der Normalfall: Logik, Randfälle, Texte, Rechte-Prüfungen. Weil: Jeder Browser-Test macht jeden späteren Prüflauf länger.
- **Browser** nur für echte Nutzerwege, je Weg der Erfolgsfall und der wichtigste Fehlerfall.
- **Gebaute App** (Browser- oder HTTP-Test gegen den ausgelieferten Build) für alles, was sich nur dort zeigt: Status und Fehlerseiten, Weiterleitungen, Wartungsmodus, Vorschaltung (Proxy, Middleware), Kopfzeilen. Ein Test je Verhalten.
- Dieselbe Prüfung läuft nie über viele Seiten im Browser (z. B. „ohne Rechte kommt 404“ je Seite), sondern ohne Browser oder einmal.

## Wo getestet wird: Nahtstellen der Spec

Gilt wie oben für neue und geänderte Tests; alte Tests legst du dafür nicht zusammen. Welche Testart, sagt der Teil darüber; wo, sagen die Nahtstellen.

- Die Spec nennt unter „Testing Decisions“ die **Nahtstellen**: die öffentlichen Grenzen, an denen getestet wird. Sie sind die Abstimmung, die `/mattpocock-skills:tdd` vor dem ersten Test verlangt. Du fragst niemanden und testest an diesen Nahtstellen. Weil: Der Mensch hat sie im Grilling festgelegt und ist im Bau nicht dabei.
- Eine **neue Nahtstelle** führst du nur ein, wenn keine aus der Spec passt, und begründest sie in deiner Schlussantwort.
- **Abgedeckt:** Jedes Akzeptanzkriterium ist von einem Test abgedeckt; ein Test darf mehrere abdecken. Abgedeckt heißt, der Test prüft den Inhalt dieses Kriteriums (Ergebnis, Text, Zustand, Ablehnung). Ein Test, der nur prüft, dass die Seite lädt oder nichts abstürzt, deckt kein Kriterium ab.
- Bei einem Bug ist die Nahtstelle die Stelle, an der der Fehler entsteht (`/mattpocock-skills:diagnosing-bugs`).

## Im Code-Review

Ein Befund ist:
- ein neuer oder geänderter Browser-Test, der nach der Regel ganz oben ohne Browser auskommt
- neues oder geändertes Verhalten der gebauten App, das dort keinen Test hat
