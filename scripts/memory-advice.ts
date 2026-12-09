// Speicher-Vorschlag für die Agent-Container (containerMemory). Rechnet nur, liest keine Dateien.
// Aufrufer: setup.sh (Startwert bei der Installation) und factory-measure (Vorschlag nach echten Bauten).
// Als Befehl (für setup.sh):  bun scripts/memory-advice.ts <RAM in MB> <preview als JSON oder null> <containerMemory>
// gibt {"gb": Vorschlag oder null, "text": Meldung} aus.

const UNITS: Record<string, number> = { "": 1, b: 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 };

/** Liest eine Speicher-Angabe im Docker-Format (3g, 1500m, 2048k, Zahl ohne Einheit = Bytes) als MB. */
export function parseMemoryMB(value: string): number {
  const m = String(value).trim().match(/^(\d+)([bkmg]?)$/i);
  if (!m) throw new Error(`Ungültige Speicher-Angabe „${value}“ (erwartet z. B. 3g, 1500m oder 2048k)`);
  return (Number(m[1]) * UNITS[m[2].toLowerCase()]) / 1024 ** 2;
}

export const SYSTEM_RESERVE_MB = 3 * 1024; // System, Docker, Runner, Chats der Projektleitung
export const PREVIEW_DEFAULT = "1500m"; // so startet der Runner die Vorschau ohne eigene Angabe
const BUFFER = 1.25; // Puffer auf die gemessene Spitze
const FEATURES = 2; // so viele zuletzt fertige Features zählen
const MIN_STEP_GB = 1; // kleinere Abweichungen sind keine Frage wert
const MIN_GB = 8; // Mindestwert für Bauten mit Browser-Tests
const GB = 1024;

export type MemoryInput = {
  ramMB: number;
  preview?: { memory?: string; max?: number } | null; // fehlt = keine Vorschau
  containerMemory: string;
  /** Nach Bauten: je fertigem Feature (älteste zuerst) die Speicherspitzen seiner Läufe (anonPeakMB). Fehlt = Installation. */
  features?: (number | null | undefined)[][];
};

export type MemoryAdvice =
  | { kind: "suggest"; gb: number; capGb: number; setGb?: number; needGb?: number }
  | { kind: "fits"; setGb: number; needGb: number }
  | { kind: "too-few-data"; features: number }
  /** suggestGb nur bei der Installation (der Deckel), setGb nur nach Bauten. */
  | { kind: "too-small"; capGb: number; needGb: number; missingGb: number; suggestGb?: number; setGb?: number };

/** Höchstwert für containerMemory: RAM − Reserve − Vorschau-Speicher × Zahl der Vorschauen, abgerundet auf ganze GB. */
function capGb(input: MemoryInput): number {
  const p = input.preview;
  const previewMB = p ? parseMemoryMB(p.memory ?? PREVIEW_DEFAULT) * (p.max ?? 1) : 0;
  return Math.max(0, Math.floor((input.ramMB - SYSTEM_RESERVE_MB - previewMB) / GB));
}

export function memoryAdvice(input: MemoryInput): MemoryAdvice {
  const cap = capGb(input);
  if (input.features) {
    const peaks = input.features.map((runs) => runs.filter((v): v is number => typeof v === "number")).filter((r) => r.length);
    if (peaks.length < FEATURES) return { kind: "too-few-data", features: peaks.length };
    const need = Math.ceil((Math.max(...peaks.slice(-FEATURES).flat()) * BUFFER) / GB);
    const setGb = parseMemoryMB(input.containerMemory) / GB;
    if (need > cap) return { kind: "too-small", capGb: cap, needGb: need, missingGb: need - cap, setGb };
    if (Math.abs(need - setGb) < MIN_STEP_GB) return { kind: "fits", setGb, needGb: need };
    return { kind: "suggest", gb: need, capGb: cap, setGb, needGb: need };
  }
  if (cap < MIN_GB) return { kind: "too-small", capGb: cap, needGb: MIN_GB, missingGb: MIN_GB - cap, suggestGb: cap };
  return { kind: "suggest", gb: cap, capGb: cap };
}

const gb = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1).replace(".", ",")} GB`;
const missing = (n: number) => (n === 1 ? `es fehlt ${gb(n)}` : `es fehlen ${gb(n)}`);
const LEVERS = "Abhilfe: der Maschine mehr RAM geben oder den Speicher der Vorschau senken (preview.memory, preview.max).";

/** Die Meldung zum Vorschlag, auf Deutsch, für Menschen. */
export function adviceText(a: MemoryAdvice): string {
  switch (a.kind) {
    case "suggest":
      return a.setGb === undefined
        ? `Vorschlag für die Speicher-Grenze der Agent-Container: ${gb(a.gb)} (so viel bleibt nach ${gb(SYSTEM_RESERVE_MB / GB)} für das System und dem Speicher der Vorschau).`
        : `Vorschlag: Speicher-Grenze von ${gb(a.setGb)} auf ${gb(a.gb)} ändern? Bedarf ${gb(a.gb)} (höchste Speicherspitze der letzten ${FEATURES} fertigen Features + 25 %), möglich sind höchstens ${gb(a.capGb)}.`;
    case "fits":
      return `Speicher-Grenze passt (eingestellt ${gb(a.setGb)}, Bedarf ${gb(a.needGb)}).`;
    case "too-few-data":
      return `Speicher: noch zu wenig Messdaten (${a.features} von ${FEATURES} fertigen Features mit Speicher-Messung).`;
    case "too-small":
      return a.suggestGb === undefined
        ? `Maschine zu klein für dieses Projekt: Bedarf ${gb(a.needGb)}, möglich sind höchstens ${gb(a.capGb)}, ${missing(a.missingGb)}. ${LEVERS}`
        : `Maschine zu klein: Die Agent-Container brauchen mindestens ${gb(a.needGb)}, möglich sind höchstens ${gb(a.capGb)}, ${missing(a.missingGb)}. ${LEVERS}${a.suggestGb >= 1 ? ` Vorschlag trotzdem: ${gb(a.suggestGb)}.` : ""}`;
  }
}

if (import.meta.main) {
  const [ram, preview, containerMemory] = process.argv.slice(2);
  try {
    const advice = memoryAdvice({ ramMB: Number(ram), preview: JSON.parse(preview || "null"), containerMemory });
    const value = advice.kind === "suggest" ? advice.gb : advice.kind === "too-small" ? advice.suggestGb ?? null : null;
    console.log(JSON.stringify({ gb: value && value >= 1 ? value : null, text: adviceText(advice) }));
  } catch (e) {
    console.log(JSON.stringify({ gb: null, text: `Kein Speicher-Vorschlag: ${(e as Error).message}` }));
  }
}
