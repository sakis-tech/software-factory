// Warteschlange für Browser-Tests (Playwright) im Job-Container.
//
// Mehrere Teil-Agenten starten ihre Browser-Tests gern gleichzeitig. Jeder Lauf bringt einen eigenen
// Dev-Server und mehrere Browser mit, zusammen reicht der Speicher des Containers dann nicht.
// Diese Datei wird über NODE_OPTIONS in jeden Node-Prozess geladen (siehe image/Dockerfile) und tut
// nur etwas, wenn der Prozess ein Testlauf ist (`playwright test`, egal ob über npx, npm run oder direkt):
//   1. Sie wartet auf einen freien Platz. Höchstens FACTORY_E2E_MAX_RUNS Läufe gleichzeitig.
//   2. Sie begrenzt die Browser pro Lauf auf FACTORY_E2E_WORKERS.
//   3. Sie beendet einen Lauf nach FACTORY_E2E_MAX_MINUTES, damit ein hängender Lauf den Platz nicht blockiert.
// Der Platz hängt an einer Dateisperre (flock) dieses Prozesses. Endet der Prozess, egal wie,
// gibt das Betriebssystem den Platz sofort frei.
// Die Zahlen kommen aus der Factory-Konfiguration ("e2e": {"maxRuns": 1, "workers": 2, "maxMinutes": 30}).
"use strict";

(() => {
  try {
    if (process.env.FACTORY_E2E_SLOT) return; // gehört schon zu einem Lauf mit Platz
    const argv = process.argv;
    if (argv[2] !== "test" || !argv[1]) return;
    const fs = require("node:fs");
    let script;
    try { script = fs.realpathSync(argv[1]); } catch { return; }
    if (!/[\\/](@playwright[\\/]test|playwright)[\\/]cli\.js$/.test(script)) return;
    const args = argv.slice(3);
    if (args.some((a) => a === "--list" || a === "--help" || a === "-h")) return; // startet keinen Browser

    const num = (v, fallback) => (Number.isInteger(Number(v)) && Number(v) >= 1 ? Number(v) : fallback);
    const maxRuns = num(process.env.FACTORY_E2E_MAX_RUNS, 1);
    const maxWorkers = num(process.env.FACTORY_E2E_WORKERS, 2);

    // Browser pro Lauf: eigene Angabe des Aufrufers bleibt, solange sie nicht über der Grenze liegt
    const rest = [];
    let workers = maxWorkers;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      let value;
      if (a === "--workers" || a === "-j") value = args[++i];
      else if (a.startsWith("--workers=")) value = a.slice("--workers=".length);
      else if (/^-j\d/.test(a)) value = a.slice(2);
      else { rest.push(a); continue; }
      workers = Math.min(num(value, maxWorkers), maxWorkers);
    }
    argv.splice(3, argv.length, ...rest, `--workers=${workers}`);

    // Platz holen: pro Platz eine Sperrdatei. Die Sperre gehört zum geöffneten Dateihandle dieses
    // Prozesses. Node vererbt es nicht an Kindprozesse (Dev-Server, Browser).
    const { spawnSync } = require("node:child_process");
    const dir = process.env.FACTORY_E2E_LOCK_DIR || "/tmp/factory-e2e";
    fs.mkdirSync(dir, { recursive: true });
    const fds = [];
    for (let i = 1; i <= maxRuns; i++) fds.push(fs.openSync(`${dir}/slot-${i}.lock`, "a"));
    const tryLock = (fd, waitSeconds) => {
      const r = spawnSync("flock", waitSeconds ? ["-w", String(waitSeconds), "3"] : ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
      if (r.error) throw r.error;
      return r.status === 0;
    };
    const say = (text) => process.stderr.write(`[factory] ${text}\n`);
    const started = Date.now();
    let got = fds.findIndex((fd) => tryLock(fd, 0));
    if (got < 0) {
      say(`Warte auf freien Platz für Browser-Tests … Das ist kein Fehler: Es ${maxRuns === 1 ? "läuft immer nur ein Testlauf" : `laufen höchstens ${maxRuns} Testläufe`} gleichzeitig, sonst reicht der Speicher nicht. Nicht abbrechen und keinen zweiten Lauf starten, es geht von selbst weiter.`);
      let lastNote = Date.now();
      for (let i = 0; got < 0; i = (i + 1) % fds.length) {
        if (tryLock(fds[i], 2)) { got = i; break; }
        if (Date.now() - lastNote >= 30_000) {
          say(`Warte weiter auf freien Platz für Browser-Tests (seit ${Math.round((Date.now() - started) / 1000)} s) …`);
          lastNote = Date.now();
        }
      }
      say(`Platz frei nach ${Math.round((Date.now() - started) / 1000)} s, Browser-Tests starten jetzt.`);
    }
    fds.forEach((fd, i) => { if (i !== got) fs.closeSync(fd); });
    process.env.FACTORY_E2E_SLOT = String(got + 1);
    say(`Browser-Tests: Platz ${got + 1} von ${maxRuns}, ${workers} Browser gleichzeitig.`);

    // Zeitgrenze: Ein hängender Lauf soll den Platz nicht für alle anderen blockieren
    const maxMinutes = Number(process.env.FACTORY_E2E_MAX_MINUTES) > 0 ? Number(process.env.FACTORY_E2E_MAX_MINUTES) : 30;
    setTimeout(() => {
      say(`Browser-Testlauf nach ${maxMinutes} Minuten beendet, damit der Platz für andere Läufe frei wird. Vermutlich hängt er (z. B. an einem Dev-Server, der nicht mehr antwortet). Alte Server beenden und neu starten.`);
      setTimeout(() => process.exit(1), 10_000).unref();
      process.kill(process.pid, "SIGTERM");
    }, maxMinutes * 60_000).unref();
  } catch (e) {
    // Die Warteschlange darf nie einen Testlauf verhindern
    try { process.stderr.write(`[factory] Warteschlange für Browser-Tests übersprungen: ${e && e.message}\n`); } catch {}
  }
})();
