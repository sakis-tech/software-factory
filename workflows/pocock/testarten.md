# Welcher Test für was

Gilt für neue und geänderte Tests; alte Tests baust du dafür nicht um. Steht in `docs/stack.md` eine genauere Fassung, geht sie vor.

- **Ohne Browser** (Unit- oder Integrationstest) ist der Normalfall: Logik, Randfälle, Texte, Rechte-Prüfungen. Weil: Jeder Browser-Test macht jeden späteren Prüflauf länger.
- **Browser** nur für echte Nutzerwege, je Weg der Erfolgsfall und der wichtigste Fehlerfall.
- **Gebaute App** (Browser- oder HTTP-Test gegen den ausgelieferten Build) für alles, was sich nur dort zeigt: Status und Fehlerseiten, Weiterleitungen, Wartungsmodus, Vorschaltung (Proxy, Middleware), Kopfzeilen. Ein Test je Verhalten.
- Dieselbe Prüfung läuft nie über viele Seiten im Browser (z. B. „ohne Rechte kommt 404“ je Seite), sondern ohne Browser oder einmal.

**Im Code-Review** ist ein Befund:
- ein neuer oder geänderter Browser-Test, der nach dieser Regel ohne Browser auskommt
- neues oder geändertes Verhalten der gebauten App, das dort keinen Test hat
