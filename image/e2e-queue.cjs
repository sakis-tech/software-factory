// Warteschlange für Browser-Tests (Playwright) im Job-Container.
//
// Mehrere Teil-Agenten starten ihre Browser-Tests gern gleichzeitig. Jeder Lauf bringt einen eigenen
// Dev-Server und mehrere Browser mit, zusammen reicht der Speicher des Containers dann nicht.
// Diese Datei wird über NODE_OPTIONS in jeden Node-Prozess geladen (siehe image/Dockerfile) und tut
// nur etwas, wenn der Prozess ein Testlauf ist (`playwright test`, egal ob über npx, npm run oder direkt):
//   1. Sie wartet auf einen freien Platz. Höchstens FACTORY_E2E_MAX_RUNS Läufe gleichzeitig.
//   2. Sie begrenzt die Browser pro Lauf auf FACTORY_E2E_WORKERS.
//   3. Sie beendet einen Lauf nach FACTORY_E2E_MAX_MINUTES, damit ein hängender Lauf den Platz nicht blockiert.
//   4. Sie wartet, bis FACTORY_E2E_MIN_FREE_MB Speicher frei sind (höchstens FACTORY_E2E_MEM_WAIT_MINUTES).
// Der Platz hängt an einer Dateisperre (flock) dieses Prozesses. Endet der Prozess, egal wie,
// gibt das Betriebssystem den Platz sofort frei.
// Die Zahlen kommen aus der Factory-Konfiguration ("e2e": {"maxRuns": 1, "workers": 2, "maxMinutes": 30}).
"use strict";

(() => {
  try {
    if (process.env.FACTORY_E2E_SLOT) return; // gehört schon zu einem Lauf mit Platz
    const argv = process.argv;
    if (!argv[1]) return;
    const fs = require("node:fs");
    let script;
    try { script = fs.realpathSync(argv[1]); } catch { return; }
    const say = (text) => process.stderr.write(`[factory] ${text}\n`);
    // Freier Speicher des Containers in MB (cgroup: Grenze - anon - shmem), null wenn unbekannt
    const freeMB = () => {
      try {
        const raw = fs.readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim();
        const max = raw === "max" ? require("node:os").totalmem() : Number(raw);
        const stat = fs.readFileSync("/sys/fs/cgroup/memory.stat", "utf8");
        const field = (k) => Number((stat.match(new RegExp(`^${k} (\\d+)$`, "m")) || [])[1] || 0);
        return Math.round((max - field("anon") - field("shmem")) / 1048576);
      } catch { return null; }
    };
    // Warten, bis minFree MB frei sind, höchstens waitMinutes; gibt den freien Speicher zurück
    function waitForMemory(what, minFree, waitMinutes) {
      const start = Date.now();
      let free = freeMB();
      if (free === null || free >= minFree) return free;
      say(`Warte auf freien Speicher für ${what}: ${free} MB frei, ${minFree} MB nötig. Das ist kein Fehler: Daneben laufen gerade andere Prüfungen. Nicht abbrechen, es geht von selbst weiter. Wer den Speicher belegt, zeigt \`factory-mem\`.`);
      let lastNote = Date.now();
      while (free !== null && free < minFree && Date.now() - start < waitMinutes * 60_000) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
        free = freeMB();
        if (Date.now() - lastNote >= 30_000) {
          say(`Warte weiter auf freien Speicher für ${what} (${free} MB frei, ${minFree} MB nötig, seit ${Math.round((Date.now() - start) / 1000)} s) …`);
          lastNote = Date.now();
        }
      }
      if (free !== null && free < minFree) say(`Nach ${waitMinutes} Minuten immer noch nur ${free} MB frei. ${what} starten trotzdem; bei Abbrüchen wegen Speichermangel erst liegengebliebene Prozesse beenden (\`factory-mem\`, \`factory-cleanup <worktree>\`).`);
      else say(`Speicher frei nach ${Math.round((Date.now() - start) / 1000)} s (${free} MB), ${what} starten jetzt.`);
      return free;
    }
    // Vitest (Plan 1.5, nachgebessert nach PROJ-12): Auch eine Vitest-Suite startet erst, wenn genug Speicher frei
    // ist. Bei PROJ-12 kam es zu 8 Speichermangel-Abbrüchen, während Teil-Agenten Vitest startete, als der Dev-Server
    // eines Browser-Tests daneben wuchs. Nur der Hauptprozess wartet (nicht die Worker); keine Platz-Sperre.
    if (/[\\/]vitest[\\/]vitest\.mjs$/.test(script)) {
      if (process.env.FACTORY_VITEST_GATED) return;
      process.env.FACTORY_VITEST_GATED = "1";
      const rest = argv.slice(2);
      if (rest.some((a) => a === "--help" || a === "-h" || a === "--version" || a === "-v" || a === "list")) return;
      const num = (v, fallback) => (Number.isInteger(Number(v)) && Number(v) >= 1 ? Number(v) : fallback);
      const waitMinutes = num(process.env.FACTORY_E2E_MEM_WAIT_MINUTES, 15);
      // Nachbesserung nach PROJ-13: Läuft gerade ein Browser-Test, wartet Vitest, bis er fertig ist (höchstens
      // waitMinutes). Der freie Speicher beim Start sagt dann nichts: Der Dev-Server des Browser-Tests wächst erst
      // danach auf mehrere GB (PROJ-13: Vitest startete 1 min nach dem Browser-Test bei genug freiem Speicher, kurz
      // darauf 2 Speichermangel-Abbrüche). Belegt ist ein Platz, solange jemand die Sperre seiner Datei hält.
      const { spawnSync } = require("node:child_process");
      const dir = process.env.FACTORY_E2E_LOCK_DIR || "/tmp/factory-e2e";
      const e2eRunning = () => {
        let names;
        try { names = fs.readdirSync(dir).filter((n) => /^slot-\d+\.lock$/.test(n)); } catch { return false; }
        return names.some((n) => {
          let fd;
          try {
            fd = fs.openSync(`${dir}/${n}`, "a");
            const r = spawnSync("flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
            return !r.error && r.status !== 0;
          } catch { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
        });
      };
      if (e2eRunning()) {
        const start = Date.now();
        say("Warte mit Vitest, bis die laufenden Browser-Tests fertig sind: Ihr Dev-Server braucht gleich viel Speicher. Das ist kein Fehler. Nicht abbrechen, es geht von selbst weiter.");
        let lastNote = Date.now();
        while (e2eRunning() && Date.now() - start < waitMinutes * 60_000) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
          if (Date.now() - lastNote >= 60_000) {
            say(`Warte weiter auf das Ende der Browser-Tests (seit ${Math.round((Date.now() - start) / 1000)} s) …`);
            lastNote = Date.now();
          }
        }
        say(`Vitest startet nach ${Math.round((Date.now() - start) / 1000)} s${e2eRunning() ? " (Browser-Tests laufen noch, Wartezeit abgelaufen)" : ""}.`);
      }
      waitForMemory("Tests (Vitest)", num(process.env.FACTORY_VITEST_MIN_FREE_MB, 2500), waitMinutes);
      return;
    }
    if (argv[2] !== "test") return;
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

    // Speicher (Plan 1.5): Ein Platz allein reicht nicht, wenn daneben z. B. Vitest-Läufe der Teil-Agenten den
    // Container füllen. Erst starten, wenn FACTORY_E2E_MIN_FREE_MB frei sind (gemessen an der cgroup, nicht `free`).
    // Höchstens FACTORY_E2E_MEM_WAIT_MINUTES warten, dann trotzdem starten, damit nichts endlos steht.
    const free = waitForMemory("Browser-Tests", num(process.env.FACTORY_E2E_MIN_FREE_MB, 3500), num(process.env.FACTORY_E2E_MEM_WAIT_MINUTES, 15));
    say(`Browser-Tests: Platz ${got + 1} von ${maxRuns}, ${workers} Browser gleichzeitig${free !== null ? `, ${free} MB Speicher frei` : ""}.`);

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
