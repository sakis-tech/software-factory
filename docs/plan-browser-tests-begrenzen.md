# Plan: Browser-Tests in der Factory begrenzen

Stand: 29.11.2026. Dieser Plan beschreibt ein Problem und das gewünschte Ergebnis. Er ist der Startpunkt für einen neuen Chat, der die Änderung an der Factory umsetzt.

## Worum es geht

Die Factory baut ein Feature, indem sie mehrere Helfer gleichzeitig an verschiedenen Teilaufgaben arbeiten lässt. Jeder Helfer prüft seine Arbeit am Ende auch im Browser: Er startet dafür die Website und öffnet einen oder mehrere Browser, die die Seiten automatisch durchklicken.

Das braucht viel Arbeitsspeicher. Gemessen an einem Next.js-Projekt mit 94 Browser-Tests:

| Browser gleichzeitig | Speicherbedarf | Dauer |
|---|---|---|
| 1 | 3,5 GB | 4 Minuten |
| 2 | 4,4 GB | 3 Minuten |
| 3 | 4,6 GB | knapp 3 Minuten |

Den größten Teil braucht die gestartete Website, nicht der Browser. Starten zwei Helfer gleichzeitig ihre Browser-Tests, sind es zusammen schnell über 7 GB.

## Das Problem

Beim Bau eines großen Features hatte die Factory 6 GB Speicher. Weil mehrere Helfer gleichzeitig Browser-Tests gestartet haben, war der Speicher voll. Das System hat deshalb 82-mal Programme beendet, meistens den Browser. Die Helfer mussten Tests wiederholen. Das hat Zeit gekostet und war unzuverlässig.

Als Soforthilfe hat die Factory jetzt 10 GB Speicher. Das reicht für **einen** Browser-Testlauf gleichzeitig, aber nicht sicher für zwei. Mehr Speicher allein löst das Problem nicht dauerhaft: Mit mehr Helfern oder größeren Projekten käme es wieder.

## Was wir haben wollen

1. **Eine feste Obergrenze:** Es läuft immer nur **1 Browser-Testlauf** gleichzeitig, mit **2 Browsern**. Das ist nach der Messung der beste Kompromiss aus Tempo und Speicher.
2. **Eine Warteschlange:** Will ein zweiter Helfer testen, während schon einer testet, wartet er kurz und kommt dann dran. Ein Lauf dauert etwa 3 Minuten, also bleibt die Wartezeit klein.
3. **Kein Hängenbleiben:** Bricht ein Testlauf ab oder stürzt er ab, wird der Platz sofort wieder frei.
4. **Nachvollziehbar:** Der wartende Helfer sieht eine klare Meldung wie „Warte auf freien Platz für Browser-Tests …“. So hält niemand das Warten für einen Fehler.
5. **Einstellbar an einer Stelle:** Die beiden Zahlen (1 Lauf, 2 Browser) stehen fest in den Einstellungen der Factory. Hat der Server später mehr Speicher, ändert man nur diese Zahlen.
6. **Für alle Projekte:** Die Lösung gehört in die Factory, nicht in das einzelne Projekt. Am Projekt wird nichts geändert.

## Was wir ausdrücklich nicht wollen

- Die Factory nicht komplizierter machen als nötig. Sie funktioniert gut, es fehlt nur diese Begrenzung.
- Keine zusätzlichen Kontrollinstanzen oder Wächter, die Befehle der Helfer abfangen.
- Keine Umbauten an Teilen, die mit den Browser-Tests nichts zu tun haben.
- Keine neue Vorgehensweise erfinden, sondern so bauen, wie die Factory ähnliche Dinge schon löst.

## So soll der neue Chat vorgehen

1. **Erst verstehen, dann bauen.** Zuerst den vorhandenen Factory-Code lesen. Besonders wichtig: wie die Factory ihre eigenen Werkzeuge baut (zum Beispiel das Werkzeug für die Pflicht-Checks), wie Einstellungen von der Einstellungsdatei bis in den Arbeitsbereich der Helfer gelangen und wo den Helfern gesagt wird, wie sie Tests starten.
2. **Plan vorlegen und auf Zustimmung warten.** In einfachen Worten erklären, was genau geändert wird und warum. Erst nach meinem Okay bauen.
3. **Gründlich prüfen, bevor es scharf geht**, in einem abgetrennten Testbereich, nicht in der laufenden Factory:
   - Zwei Testläufe gleichzeitig starten: Der zweite muss warten und danach normal durchlaufen.
   - Einen Testlauf absichtlich abbrechen: Der Platz muss sofort wieder frei sein.
   - Speicher beobachten: Er soll unter 5 GB bleiben.
   - Die vorhandenen Tests der Factory müssen weiter bestehen.
4. **Nur scharf schalten, wenn die Factory gerade nichts baut.** Ein laufender Auftrag darf nicht gestört werden.
5. **Festhalten:** Änderung im Fork `sakis-tech/software-factory` speichern und hochladen, die README um einen kurzen Abschnitt ergänzen. Der Fork ist öffentlich: keine privaten Adressen oder Projektdetails hineinschreiben.
6. **Zum Schluss:** In einfachen Worten berichten, was geändert wurde und was die Prüfung ergeben hat.

## Woran man erkennt, dass es fertig ist

- Beim nächsten großen Feature gibt es keine abgestürzten Browser mehr wegen Speichermangel.
- In den Aufzeichnungen der Helfer sieht man, dass sie bei Bedarf kurz warten und dann testen.
- Die beiden Zahlen stehen in den Einstellungen der Factory und sind in der README erklärt.
