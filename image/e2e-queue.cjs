// Ein Schloss für Testläufe (Vitest und Playwright) im Job-Container.
//
// Mehrere Teil-Agenten starten ihre Tests gern gleichzeitig, zusammen reicht der Speicher des Containers dann nicht.
// Diese Datei wird über NODE_OPTIONS in jeden Node-Prozess geladen (siehe image/Dockerfile) und tut nur etwas, wenn der
// Prozess ein Testlauf ist (`vitest` oder `playwright test`, egal ob über npx, npm run oder direkt):
//   1. Sie wartet auf freie Plätze. Es gibt FACTORY_TEST_SLOTS: Ein Vitest-Lauf braucht einen, ein Browser-Test alle.
//   2. Sie begrenzt die Browser pro Browser-Test auf FACTORY_E2E_WORKERS.
//   3. Sie beendet einen Lauf nach FACTORY_TEST_MAX_MINUTES, damit ein hängender Lauf nur sich selbst kostet.
// Ein Platz hängt an einer Dateisperre (flock) dieses Prozesses. Endet der Prozess, egal wie, gibt das Betriebssystem
// den Platz sofort frei. Wer wartet, hält die Warteschlangen-Sperre, bis er alle seine Plätze hat: So geht es nach
// Ankunft, und es sammelt immer nur ein Lauf Plätze ein (keine Verklemmung).
// Die Zahlen kommen aus der Factory-Konfiguration ("tests": {"slots": 2, "maxMinutes": 15}, "e2e": {"workers": 2}).
"use strict";

(() => {
  try {
    const argv = process.argv;
    if (!argv[1] || !require("node:worker_threads").isMainThread) return;
    const fs = require("node:fs");
    let script;
    try { script = fs.realpathSync(argv[1]); } catch { return; }
    const vitest = /[\\/]vitest[\\/]vitest\.mjs$/.test(script);
    const browser = argv[2] === "test" && /[\\/](@playwright[\\/]test|playwright)[\\/]cli\.js$/.test(script);
    if (!vitest && !browser) return;
    // Hilfe, Version und Auflisten führen keine Tests aus
    if (argv.slice(2).some((a) => ["--help", "-h", "--version", "-v", "--list"].includes(a))) return;
    if (vitest && ["list", "init"].includes(argv[2])) return;

    const say = (text) => process.stderr.write(`[factory] ${text}\n`);
    const num = (v, fallback) => (Number.isInteger(Number(v)) && Number(v) >= 1 ? Number(v) : fallback);

    // Browser pro Lauf: eigene Angabe des Aufrufers bleibt, solange sie nicht über der Grenze liegt
    let workers = num(process.env.FACTORY_E2E_WORKERS, 2);
    if (browser) {
      const max = workers;
      const rest = [];
      for (let i = 3; i < argv.length; i++) {
        const a = argv[i];
        let value;
        if (a === "--workers" || a === "-j") value = argv[++i];
        else if (a.startsWith("--workers=")) value = a.slice("--workers=".length);
        else if (/^-j\d/.test(a)) value = a.slice(2);
        else { rest.push(a); continue; }
        workers = Math.min(num(value, max), max);
      }
      argv.splice(3, argv.length, ...rest, `--workers=${workers}`);
    }

    if (process.env.FACTORY_TEST_SLOT) return; // gehört schon zu einem Lauf mit Platz
    process.env.FACTORY_TEST_SLOT = "1";
    const what = vitest ? "Vitest" : "Browser-Tests";
    try { takeSlots(); } catch (e) {
      // Das Schloss darf nie einen Testlauf verhindern
      say(`Schloss für Tests übersprungen: ${e && e.message}`);
    }
    if (browser) say(`Browser-Tests starten, ${workers} Browser gleichzeitig.`);
    limitTime();

    function takeSlots() {
      const { spawnSync } = require("node:child_process");
      const slots = num(process.env.FACTORY_TEST_SLOTS, 2);
      const need = vitest ? 1 : slots;
      const dir = process.env.FACTORY_TEST_LOCK_DIR || "/tmp/factory-tests";
      fs.mkdirSync(dir, { recursive: true });
      // Die Sperre gehört zum geöffneten Dateihandle dieses Prozesses. Node vererbt es nicht an Kindprozesse.
      const open = (name) => fs.openSync(`${dir}/${name}.lock`, "a");
      const tryLock = (fd) => {
        const r = spawnSync("flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
        if (r.error) throw r.error;
        return r.status === 0;
      };
      const waitText = `Warte auf freien Platz für Tests (${what}) … Das ist kein Fehler: Daneben laufen schon Tests, für mehr reicht der Speicher nicht. Nicht abbrechen und keinen zweiten Lauf starten, es geht von selbst weiter.`;
      const queue = open("queue");
      const free = [];
      const got = [];
      try {
        const started = Date.now();
        let waited = false;
        const noteWait = () => { if (!waited) { waited = true; say(waitText); } };
        if (!tryLock(queue)) {
          // Blockierend, ohne Zeitgrenze: Nur so hält der Kernel die Reihenfolge der Wartenden ein. Die Meldung kommt erst
          // nach einer Sekunde, damit zwei Läufe, die nur gleichzeitig starten, nicht vom Warten berichten.
          const r = spawnSync("sh", ["-c", '(sleep 1; echo "[factory] $1" >&2) 3>&- & note=$!; flock 3; code=$?; kill $note 2>/dev/null; exit $code', "sh", waitText],
            { stdio: ["ignore", "ignore", "inherit", queue] });
          if (r.error || r.status !== 0) throw r.error || new Error(`flock endete mit ${r.status ?? r.signal}`);
          waited = Date.now() - started >= 1000;
        }
        for (let i = 1; i <= slots; i++) free.push(open(`slot-${i}`));
        for (;;) {
          for (let i = 0; i < free.length && got.length < need;) {
            if (tryLock(free[i])) got.push(...free.splice(i, 1));
            else i++;
          }
          if (got.length >= need) break;
          noteWait();
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
        }
        if (waited) say(`Platz frei nach ${Math.round((Date.now() - started) / 1000)} s, ${what} startet jetzt.`);
      } catch (e) {
        for (const fd of got) fs.closeSync(fd);
        throw e;
      } finally {
        for (const fd of [...free, queue]) fs.closeSync(fd);
      }
    }

    // Zeitgrenze, erst ab hier gezählt (nicht beim Warten)
    function limitTime() {
      const minutes = Number(process.env.FACTORY_TEST_MAX_MINUTES) > 0 ? Number(process.env.FACTORY_TEST_MAX_MINUTES) : 15;
      setTimeout(() => {
        say(`${what}: Testlauf nach ${minutes} Minuten beendet, damit der Platz für andere Läufe frei wird. Vermutlich hängt er (z. B. an einem Test ohne Ende oder einem Server, der nicht mehr antwortet). Dauert er nur lange, teile ihn in kleinere Läufe auf.`);
        const pids = [...descendants(process.pid), process.pid];
        // Wer nicht reagiert, wird nach 10 Sekunden hart beendet, auch wenn dieser Prozess dann schon weg ist
        try {
          require("node:child_process").spawn("sh", ["-c", 'sleep 10; kill -KILL "$@"', "sh", ...pids.map(String)], { detached: true, stdio: "ignore" }).unref();
        } catch {}
        for (const pid of pids) try { process.kill(pid, "SIGTERM"); } catch {}
      }, Math.min(minutes * 60_000, 2 ** 31 - 1)).unref();
    }

    /** Alle Kindprozesse (Worker, Browser, Dev-Server), auch indirekte */
    function descendants(root) {
      const children = new Map();
      try {
        for (const entry of fs.readdirSync("/proc")) {
          if (!/^\d+$/.test(entry)) continue;
          try {
            const stat = fs.readFileSync(`/proc/${entry}/stat`, "utf8");
            const parent = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
            children.set(parent, [...(children.get(parent) ?? []), Number(entry)]);
          } catch {}
        }
      } catch {}
      const all = [];
      const walk = (pid) => { for (const child of children.get(pid) ?? []) { all.push(child); walk(child); } };
      walk(root);
      return all;
    }
  } catch (e) {
    try { process.stderr.write(`[factory] Schloss für Tests übersprungen: ${e && e.message}\n`); } catch {}
  }
})();
