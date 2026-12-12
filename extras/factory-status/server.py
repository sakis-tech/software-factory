#!/usr/bin/env python3
"""Factory-Statusseite: liest nur, ändert nichts an der Factory.

Quellen: systemd (Dienste), journalctl (Runner-Ereignisse), Docker (Job-Container),
/var/lib/software-factory (Status-Datei des Runners, Job-Ordner, Metriken), gh (Issue-Status).
Tickets, Skill, Tätigkeit und Prüflauf erkennt der Runner selbst und schreibt sie in seine Status-Datei; die Seite liest sie nur.
Lauscht nur auf 127.0.0.1; erreichbar über einen Proxy wie `tailscale serve`.
"""
import json, os, re, subprocess, threading, time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = int(os.environ.get("PORT", "4100"))
DATA = Path(os.environ.get("FACTORY_DATA_DIR", "/var/lib/software-factory"))
CONFIG = Path("/etc/software-factory/config.json")
HERE = Path(__file__).resolve().parent
BUSY_LOAD = 0.1        # ab so vielen Kernen im Schnitt rechnet ein stiller Lauf noch (wie im Runner)
STALE_TICKS = 5        # älter als so viele Durchgänge → Status-Datei des Runners gilt als veraltet

STATUS_DE = {
    "new": "Neu", "checking": "In Prüfung", "question": "Rückfrage", "rejected": "Abgelehnt",
    "approved": "Freigegeben", "working": "In Arbeit", "accepting": "Abnahme", "review": "Review",
    "done": "Fertig", "failed": "Fehlgeschlagen", "paused": "Pause (Limit/Netz)",
    "restarted": "neu gestartet",
}
STEP_DE = {"architecture": "Architektur", "diagnosing": "Fehlersuche", "implementing": "Umsetzung", "verifying": "Tests"}
PHASE_DE = {"check": "Prüfung", "build": "Bau", "accept": "Abnahme"}
CAUSE_DE = {"hang": "Hänger erkannt", "crash": "Lauf abgestürzt", "lost": "Lauf verloren gegangen", "no-result": "Lauf ohne Ergebnis beendet"}


def runner_status():
    """Urteil des Runners über die laufenden Läufe (Status-Datei). "problem" ist gesetzt, wenn sie fehlt oder veraltet ist."""
    try:
        s = json.loads((DATA / "state" / "runner-status.json").read_text())
        at = iso_to_ts(s["at"])
        age = now() - at
        if age > STALE_TICKS * float(s.get("pollSeconds") or 60):
            return {**s, "problem": f"Die Status-Datei der Factory ist veraltet (letzter Durchgang vor {int(age // 60)} Min)."}
        return {**s, "problem": None}
    except Exception:
        return {"runs": [], "lastRestart": None, "problem": "Die Status-Datei der Factory fehlt oder ist nicht lesbar."}


def restart_text(rs, repo, job):
    """„Hänger erkannt, neu gestartet (14:05)“, wenn dieser Lauf der Neustart ist (gleiche Phase, bald danach gestartet), sonst None."""
    r = rs.get("lastRestart")
    if not r or (r.get("repo"), r.get("issue"), r.get("phase")) != (repo, job["issue"], job["phase"]):
        return None
    ts = iso_to_ts(r.get("at", ""))
    if not ts or not job["started"] or not -60 <= job["started"] - ts <= 3600:
        return None
    return f"{CAUSE_DE.get(r.get('cause'), r.get('cause'))}, neu gestartet" + (f" ({datetime.fromtimestamp(ts).strftime('%d.%m. %H:%M')})" if ts else "")


def limit_pause():
    """Aktive Pause wegen Claude-Nutzungslimit (vom Runner geschrieben) oder None."""
    try:
        p = json.loads((DATA / "state" / "limit-pause.json").read_text())
        until = float(p.get("until", 0)) / 1000
        return {"until": until, "type": p.get("type", ""), "reason": p.get("reason", "")} if until > now() else None
    except Exception:
        return None


def limits():
    """Letzter bekannter Stand der Claude-Limits (vom Runner aus den Protokollen gespeichert)."""
    try:
        l = json.loads((DATA / "state" / "limits.json").read_text())
        out = {"at": l.get("at", 0) / 1000, "windows": {}}
        for name, w in (l.get("windows") or {}).items():
            out["windows"][name] = {"utilization": w.get("utilization", 0), "resetsAt": w.get("resetsAt", 0) / 1000, "status": w.get("status", "")}
        return out
    except Exception:
        return None


FACTORY_DIR = Path(os.environ.get("FACTORY_DIR", "/opt/software-factory"))


def skills():
    """Skill-Stand: geprüfter Stand (skills.json im Factory-Repo), Vorab-Prüfung und monatliche Prüfung (beide vom Runner)."""
    out = {"pinned": None, "gate": None, "update": None}
    try:
        p = json.loads((FACTORY_DIR / "skills.json").read_text())
        out["pinned"] = {"commit": p.get("commit", ""), "date": p.get("date", "")}
    except Exception:
        pass
    try:
        out["gate"] = json.loads((DATA / "state" / "skills-gate.json").read_text())
    except Exception:
        pass
    try:
        u = json.loads((DATA / "state" / "skills-update.json").read_text())
        if out["pinned"] and u.get("pinned") == out["pinned"]["commit"]:
            out["update"] = {k: u.get(k) for k in ("checkedAt", "failedAt", "latest", "ahead", "affected", "affectedSkills")}
    except Exception:
        pass
    return out


def skills_line(sk):
    """Eine Zeile für die Statusseite, nur ein Hinweis (die Ampel ändert sich dadurch nicht)."""
    pin = sk.get("pinned")
    if not pin:
        return "Skills: geprüfter Stand unbekannt (skills.json fehlt)"
    def de(d):
        try:
            return datetime.fromisoformat(str(d).replace("Z", "+00:00")).strftime("%d.%m.%Y")
        except Exception:
            return str(d or "?")
    line = f"Skills: geprüfter Stand vom {de(pin['date'])} ({pin['commit'][:7]})"
    u = sk.get("update") or {}
    if u.get("ahead"):
        betroffen = "ja (" + ", ".join(u.get("affectedSkills") or []) + ")" if u.get("affected") else "nein"
        line += f" · neuer Stand vom {de((u.get('latest') or {}).get('date'))} verfügbar ({u['ahead']} Änderungen, Factory-Skills betroffen: {betroffen})"
    elif u.get("checkedAt"):
        line += f" · aktuell (geprüft am {de(u['checkedAt'])})"
    return line


NEEDS_HUMAN = {"question", "rejected", "review", "failed"}


def run(cmd, timeout=10):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout).stdout
    except Exception:
        return ""


def now():
    return time.time()


def iso_to_ts(s):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def service(name):
    out = run(["systemctl", "show", name, "--property=ActiveState,SubState,ActiveEnterTimestamp,NRestarts"])
    props = dict(l.split("=", 1) for l in out.splitlines() if "=" in l)
    since = None
    if props.get("ActiveEnterTimestamp"):
        try:
            since = datetime.strptime(props["ActiveEnterTimestamp"].rsplit(" ", 1)[0], "%a %Y-%m-%d %H:%M:%S").timestamp()
        except Exception:
            pass
    return {"name": name, "active": props.get("ActiveState") == "active",
            "state": props.get("SubState", "?"), "since": since, "restarts": int(props.get("NRestarts", "0") or 0)}


def runner_events(n=300):
    events = []
    for line in run(["journalctl", "-u", "software-factory", "-n", str(n), "-o", "cat", "--no-pager"]).splitlines():
        try:
            e = json.loads(line)
        except Exception:
            continue
        if isinstance(e, dict) and "event" in e:
            e["ts"] = iso_to_ts(e.get("t", ""))
            events.append(e)
    return events


_issues_cache = {"at": 0, "data": None}


def issues(repo):
    if _issues_cache["data"] is not None and now() - _issues_cache["at"] < 60:
        return _issues_cache["data"]
    out = run(["gh", "issue", "list", "-R", repo, "--label", "factory", "--state", "all", "--limit", "30",
               "--json", "number,title,state,labels,updatedAt,url"], timeout=20)
    try:
        data = []
        for i in json.loads(out):
            stage = next((l["name"][8:] for l in i["labels"] if l["name"].startswith("factory:")), "new")
            if i["state"] == "CLOSED":
                stage = "done"
            data.append({"number": i["number"], "title": i["title"], "stage": stage,
                         "stageDe": STATUS_DE.get(stage, stage), "updated": iso_to_ts(i["updatedAt"]), "url": i["url"]})
        _issues_cache.update(at=now(), data=data)
    except Exception:
        pass  # alten Stand behalten
    return _issues_cache["data"] or []


def tail_lines(path, size=400_000):
    try:
        with open(path, "rb") as f:
            f.seek(0, 2)
            end = f.tell()
            f.seek(max(0, end - size))
            return f.read().decode("utf-8", "replace").splitlines()[1:]
    except Exception:
        return []


def short(s, n=110):
    s = " ".join(str(s).split())
    return s if len(s) <= n else s[: n - 1] + "…"


def ticket_panel(feature):
    """Tickets eines Features aus der Status-Datei, mit Zählung je Stufe (fehlende Felder: leer)."""
    items = [{"number": t.get("number"), "title": re.sub(r"^\s*PROJ-\d+(\s*·\s*\d+)?\s*:\s*", "", str(t.get("title", ""))),
              "state": t.get("stage") if t.get("stage") in ("open", "working", "built", "merging", "done") else "open",
              "url": t.get("url", ""), "at": None} for t in (feature.get("tickets") or []) if isinstance(t, dict)]
    out = {"issue": feature.get("issue"), "total": len(items), "items": items}
    for k in ("done", "working", "built", "merging", "open"):
        out[k] = sum(i["state"] == k for i in items)
    return out


def container_state(name):
    out = run(["docker", "inspect", "--format", "{{json .State}}", name])
    try:
        st = json.loads(out)
        return {"running": st.get("Running", False), "started": iso_to_ts(st.get("StartedAt", "")[:26] + "Z")}
    except Exception:
        return None


def cpu_percent(name):
    out = run(["docker", "stats", "--no-stream", "--format", "{{.CPUPerc}}", name], timeout=15).strip()
    try:
        return float(out.rstrip("%"))
    except ValueError:
        return None


def jobs(repo):
    res = []
    prefix = repo.replace("/", "__") + "__"
    for d in sorted((DATA / "jobs").glob(prefix + "*")):
        try:
            n = int(d.name[len(prefix):])
        except ValueError:
            continue
        cname = "sf-" + repo.replace("/", "-") + f"-{n}"
        cs = container_state(cname)
        st = {}
        try:
            st = json.loads((d / "status.json").read_text())
        except Exception:
            pass
        mtimes = [p.stat().st_mtime for p in (d / "claude.jsonl", d / "status.json", d / "claude.err") if p.exists()]
        res.append({
            "issue": n, "container": cname, "running": bool(cs and cs["running"]),
            "started": cs["started"] if cs else None,
            "lastSign": max(mtimes) if mtimes else None,
            "status": st.get("status"), "step": st.get("step"), "stepDe": STEP_DE.get(st.get("step"), st.get("step")),
            "phase": st.get("phase"), "phaseDe": PHASE_DE.get(st.get("phase"), st.get("phase")),
            "summary": st.get("summary"), "question": st.get("question"),
            "cpu": cpu_percent(cname) if cs and cs["running"] else None,
        })
    return res


def today_metrics():
    start = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    runs, cost, failed = 0, 0.0, 0
    for line in tail_lines(DATA / "metrics.jsonl", 200_000):
        try:
            m = json.loads(line)
        except Exception:
            continue
        ts = iso_to_ts(m.get("t", ""))
        if ts and ts >= start:
            runs += 1
            cost += m.get("costUsd") or 0
            failed += m.get("status") == "failed"
    return {"runs": runs, "costUsd": round(cost, 2), "failed": failed}


EVENT_DE = {
    "runner:started": "Factory gestartet", "job:started": "Lauf gestartet", "job:finished": "Lauf beendet",
    "job:done": "Feature fertig (gemergt)", "job:stopped": "Lauf gestoppt", "preview:started": "Vorschau gestartet",
    "preview:stopped": "Vorschau gestoppt", "repo:error": "GitHub-Fehler", "board:sync-error": "Board-Fehler",
    "image:building": "Baut Job-Image", "job:hang": "Lauf steht still", "job:restart": "Automatischer Neustart", "image:built": "Job-Image fertig",
}


def timeline(events):
    out = []
    for e in events:
        if e["event"] not in EVENT_DE:
            continue
        txt = EVENT_DE[e["event"]]
        if e.get("issue"):
            txt += f" · #{e['issue']}"
        if e.get("phase"):
            txt += f" · {PHASE_DE.get(e['phase'], e['phase'])}"
        if e.get("mode") and e["mode"] != "new":
            txt += f" ({e['mode']})"
        if e["event"] == "job:finished":
            txt += f" → {STATUS_DE.get(e.get('status'), e.get('status'))}"
            if e.get("minutes") is not None:
                txt += f", {e['minutes']} Min"
        if e["event"] == "job:restart":
            txt += f" ({CAUSE_DE.get(e.get('cause'), e.get('cause'))})"
        bad = e["event"] in ("repo:error", "board:sync-error") or (e["event"] == "job:finished" and e.get("status") == "failed")
        out.append({"ts": e["ts"], "text": txt, "bad": bad, "detail": short(e.get("problem") or e.get("error") or "", 200)})
    return out[-15:][::-1]


def build_status():
    cfg = {}
    try:
        cfg = json.loads(CONFIG.read_text())
    except Exception:
        pass
    repo = (cfg.get("repos") or [""])[0]
    timeout_min = cfg.get("jobTimeoutMinutes", 90)
    t = now()

    runner, lead, remote = service("software-factory"), service("factory-lead"), service("claude-remote")
    events = runner_events()
    iss = issues(repo)
    js = jobs(repo)
    running = [j for j in js if j["running"]]
    gh_errors = [e for e in events if e["event"] == "repo:error" and e["ts"] and t - e["ts"] < 5 * 60]
    waiting = [i for i in iss if i["stage"] in NEEDS_HUMAN]

    rs = runner_status()
    verdicts = {r.get("issue"): r for r in rs["runs"] if r.get("repo") == repo}
    for j in js:
        r = verdicts.get(j["issue"], {}) if j["running"] else {}
        j["activity"], j["skill"], j["pruefung"], j["seit"] = r.get("taetigkeit") or None, r.get("skill") or None, r.get("pruefung") or None, iso_to_ts(r.get("seit") or "")
        j["verdict"] = None if rs["problem"] or not j["running"] else verdicts.get(j["issue"], {"verdict": "arbeitet", "quietMinutes": 0, "load": None})
        if j["verdict"]:
            j["verdict"]["busy"] = (j["verdict"].get("load") or 0) >= BUSY_LOAD
        j["restart"] = restart_text(rs, repo, j)

    sk = skills()
    gate = sk.get("gate") or {}

    level, title, detail = "ok", "", ""
    if not runner["active"]:
        level, title, detail = "bad", "Factory läuft nicht", "Der Dienst software-factory ist gestoppt oder abgestürzt."
    elif gate.get("ok") is False:
        level, title = "bad", "Skill-Stand passt nicht"
        detail = (str(gate.get("reason", "")) + " Es startet kein neuer Lauf" + (", der laufende läuft zu Ende" if running else "") +
                  ". Abhilfe: " + str(gate.get("fix", "")).replace("`", ""))
    elif rs["problem"]:
        level, title = "warn", "Stand unbekannt"
        detail = rs["problem"] + (f" Es läuft #{running[0]['issue']}, ob der Lauf arbeitet, ist gerade nicht zu sehen." if running else "")
    elif running:
        j = running[0]
        v = j["verdict"]
        elapsed = t - (j["started"] or t)
        what = f"#{j['issue']} · {j['phaseDe'] or 'Lauf'}" + (f" · {j['stepDe']}" if j.get("stepDe") and j.get("phase") == "build" else "")
        if v["verdict"] == "haenger":
            level, title = "bad", "Hänger erkannt"
            detail = f"{what}: still seit {v['quietMinutes']} Min und kaum Rechenlast. Die Factory beendet den Lauf."
        elif v["verdict"] == "still" and v["busy"]:
            level, title = "ok", "Arbeitet (still)"
            detail = f"{what}: still seit {v['quietMinutes']} Min, aber der Container rechnet, vermutlich laufen Tests."
        elif v["verdict"] == "still":
            level, title = "warn", "Ungewöhnlich still"
            detail = f"{what}: still seit {v['quietMinutes']} Min."
        elif elapsed > timeout_min * 60 * 0.85:
            level, title = "warn", "Arbeitet – kurz vor Zeitlimit"
            detail = f"{what}: läuft seit {int(elapsed // 60)} von max. {timeout_min} Min."
        else:
            level, title, detail = "ok", "Arbeitet", what
        if j["restart"]:
            detail += f" · {j['restart']}"
    elif limit_pause() or any(i["stage"] == "paused" for i in iss):
        lp = limit_pause()
        p = next((i for i in iss if i["stage"] == "paused"), None)
        level, title = "warn", "Pause wegen Limit"
        art = "5-Stunden-Limit" if lp and lp["type"] == "five_hour" else "Wochenlimit" if lp and lp["type"].startswith("seven_day") else "Nutzungslimit"
        wann = f"geht um {datetime.fromtimestamp(lp['until']).strftime('%H:%M')} automatisch weiter" if lp else "geht gleich automatisch weiter"
        if lp and lp.get("reason") == "vorsorglich" and not p:
            title = "Wartet auf Limit-Rücksetzung"
            detail = f"Das 5-Stunden-Limit ist fast aufgebraucht. Der nächste Schritt startet automatisch um {datetime.fromtimestamp(lp['until']).strftime('%H:%M')}, damit er nicht mittendrin abgeschnitten wird. Du musst nichts tun."
        else:
            detail = (f"#{p['number']} {p['title']}: " if p else "") + f"Das {art} von Claude ist erreicht, die Factory {wann}. Du musst nichts tun."
        if lp and lp["type"] == "network":
            title = "Pause wegen Netzausfall"
            detail = (f"#{p['number']} {p['title']}: " if p else "") + f"Claude oder GitHub war nicht erreichbar. Die Factory prüft das Netz und {wann}. Du musst nichts tun."
    elif waiting:
        i = waiting[0]
        level, title = "wait", "Wartet auf dich"
        detail = f"#{i['number']} {i['title']}: {i['stageDe']}"
    else:
        level, title, detail = "idle", "Leerlauf", "Kein Feature in Arbeit."
    if gh_errors and level in ("ok", "idle", "wait"):
        level, title = "warn", title + " – GitHub gestört"
        detail += " Die Factory erreicht GitHub gerade nicht."

    open_issues = {i["number"] for i in iss if i["stage"] != "done"}
    tix = [ticket_panel(f) for f in (rs.get("features") or []) if isinstance(f, dict) and f.get("repo") == repo and f.get("issue") in open_issues]

    return {
        "tickets": tix,
        "now": t, "level": level, "title": title, "detail": detail, "repo": repo,
        "timeoutMin": timeout_min, 
        "services": [runner, lead, remote], "jobs": js, "issues": iss[:10],
        "timeline": timeline(events), "today": today_metrics(),
        "limits": limits(), "limitPause": limit_pause(),
        "project": cfg.get("project"),
        "skills": skills_line(sk),
    }


_cache = {"at": 0, "data": None}
_lock = threading.Lock()


def cached_status():
    with _lock:
        if _cache["data"] is None or now() - _cache["at"] > 10:
            _cache.update(at=now(), data=build_status())
        return _cache["data"]


class Handler(BaseHTTPRequestHandler):
    def send(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in ("/", "/index.html"):
            self.send(200, (HERE / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif path == "/api/status":
            try:
                self.send(200, json.dumps(cached_status()).encode(), "application/json")
            except Exception as e:
                self.send(500, json.dumps({"error": str(e)}).encode(), "application/json")
        else:
            self.send(404, b"not found", "text/plain")

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
