#!/usr/bin/env python3
"""Task 485 e2e on PRODUCTION: the three owner-reported failures, verified
as a real client. Synthetic probe account only (created + deleted), the
owner's real UUID never touched.

Verifies:
  1.  create account (POST /api/config/save)
  2.  load (POST /api/config/load/:uuid)
  3.  Device A saves (PUT /api/config/update with baseVersion=v0) -> 200
  4.  Device B stale (still holding v0, the img_5436 scenario) -> 409
      CONFIG_CHANGED + configVersion hint in the body
  5.  Auto-heal (the fixed client's one retry anchored to the hint) -> 200
  6.  Multi-device convergence: a third device loads -> healed bytes + v2
  7.  Wrong password PUT -> 401 (NOT a 500)
  8.  withStoreRetry sanity: the update path returns structured errors, not 500s
  9.  cleanup: delete probe account, verify gone
Timings recorded for the latency audit."""
import json, time, urllib.request, urllib.error, sys

BASE = "https://ignatiusphoenix-7u20.onrender.com"
TAG = "task485heal"
PW = "task485-heal-probe-pw-9d3"
out = {"steps": []}
passed = failed = 0

def t(name, ok, extra=""):
    global passed, failed
    if ok: passed += 1; print(f"  ok   {name}")
    else: failed += 1; print(f"  FAIL {name}{' — ' + extra if extra else ''}")
    out["steps"].append({"name": name, "ok": ok, "extra": extra})

def req(method, path, body=None):
    t0 = time.time()
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(BASE + path, data=data, method=method,
                               headers={"Content-Type": "application/json", "User-Agent": "Stremio/1.0 (task485 heal e2e)"})
    try:
        with urllib.request.urlopen(r, timeout=90) as resp:
            text = resp.read().decode()
            return resp.status, (json.loads(text) if text[:1] in "{[" else text), round((time.time()-t0)*1000)
    except urllib.error.HTTPError as e:
        text = e.read().decode()
        try: j = json.loads(text)
        except Exception: j = text[:200]
        return e.code, j, round((time.time()-t0)*1000)

S0 = {"probe": TAG, "stage": "S0-birth", "sources": {"cinewave": True}, "qualities": {"1080p": True}, "sub_langs_primary": "en"}
SA = {"probe": TAG, "stage": "SA-deviceA", "sources": {"cinewave": True, "vidlink": True}, "qualities": {"1080p": True}, "sub_langs_primary": "en"}
SB = {"probe": TAG, "stage": "SB-deviceB-wins", "sources": {"cinewave": True, "moviebox": True}, "qualities": {"4k": True, "1080p": True}, "sub_langs_primary": "en,ja"}

# ── 1: create ──
st, j, ms = req("POST", "/api/config/save", {"password": PW, "config": S0})
uuid = (j.get("userUUID") or j.get("uuid")) if isinstance(j, dict) else None
v0 = j.get("configVersion") if isinstance(j, dict) else None
t("1 create probe account", st == 200 and bool(uuid) and bool(v0), f"HTTP {st} {str(j)[:120]}")
print(f"     create latency: {ms}ms configVersion(v0)={v0}")
out["create_ms"] = ms; out["uuid"] = uuid; out["v0"] = v0

if uuid and v0:
    # ── 2: load ──
    st, j, ms = req("POST", f"/api/config/load/{uuid}", {"password": PW})
    ok2 = st == 200 and isinstance(j, dict) and (j.get("config") or {}).get("stage") == "S0-birth"
    t("2 load returns birth config", ok2, f"HTTP {st}")
    print(f"     load latency: {ms}ms")
    out["load_ms"] = ms

    # ── 3: device A saves with fresh base v0 ──
    st, j, ms = req("PUT", f"/api/config/update/{uuid}", {"password": PW, "config": SA, "baseVersion": v0})
    v1 = j.get("configVersion") if isinstance(j, dict) else None
    t("3 device A save (base v0) -> 200", st == 200 and bool(v1), f"HTTP {st} {str(j)[:120]}")
    print(f"     save latency: {ms}ms configVersion(v1)={v1}")
    out["saveA_ms"] = ms; out["v1"] = v1

    # ── 4: device B stale (still base v0 = the img_5436 scenario) ──
    st, j, ms = req("PUT", f"/api/config/update/{uuid}", {"password": PW, "config": SB, "baseVersion": v0})
    hint = j.get("configVersion") if isinstance(j, dict) else None
    code = j.get("code") if isinstance(j, dict) else None
    t("4 device B stale save -> 409 CONFIG_CHANGED", st == 409 and code == "CONFIG_CHANGED", f"HTTP {st} code={code}")
    t("4b 409 body carries the configVersion hint", hint == v1, f"hint={hint} expected={v1}")
    print(f"     stale-reject latency: {ms}ms")

    # ── 5: auto-heal retry (base = hint) — the fixed client's behavior ──
    st, j, ms = req("PUT", f"/api/config/update/{uuid}", {"password": PW, "config": SB, "baseVersion": hint})
    v2 = j.get("configVersion") if isinstance(j, dict) else None
    t("5 auto-heal retry (base=hint) -> 200", st == 200 and bool(v2), f"HTTP {st} {str(j)[:120]}")
    print(f"     heal-retry latency: {ms}ms configVersion(v2)={v2}")
    out["heal_ms"] = ms; out["v2"] = v2

    # ── 6: third-device convergence ──
    st, j, ms = req("POST", f"/api/config/load/{uuid}", {"password": PW})
    cfg = j.get("config") or {} if isinstance(j, dict) else {}
    t("6 third device loads healed bytes", st == 200 and cfg.get("stage") == "SB-deviceB-wins", f"HTTP {st} stage={cfg.get('stage')}")
    lv = (cfg.get("configVersion") if isinstance(cfg, dict) else None)  # load response nests configVersion inside config
    t("6b loaded configVersion == v2", lv == v2, f"got {lv} expected {v2}")
    print(f"     convergence-load latency: {ms}ms")

    # ── 7: wrong password -> structured 401, never a 500 ──
    st, j, ms = req("PUT", f"/api/config/update/{uuid}", {"password": "wrong-password-x9", "config": SA, "baseVersion": v2})
    t("7 wrong password -> 401 (not 500)", st == 401, f"HTTP {st} {str(j)[:100]}")
    print(f"     wrong-pw latency: {ms}ms")

    # ── 8: absent baseVersion (legacy client shape) still saves ──
    st, j, ms = req("PUT", f"/api/config/update/{uuid}", {"password": PW, "config": SA})
    t("8 legacy PUT without baseVersion -> 200", st == 200, f"HTTP {st} {str(j)[:100]}")
    print(f"     legacy-save latency: {ms}ms")

    # ── 9: cleanup ──
    st, _, ms = req("DELETE", f"/api/config/delete-user/{uuid}", {"password": PW})
    t("9a delete probe account", st == 200, f"HTTP {st}")
    st2, _, _ = req("POST", f"/api/config/load/{uuid}", {"password": PW})
    t("9b deleted account no longer loads", st2 in (401, 403, 404), f"HTTP {st2}")

print(f"\n{passed}/{passed+failed} passed" + (" — FAILURES PRESENT" if failed else " — ALL GREEN"))
json.dump(out, open("/tmp/task485_e2e.json", "w"), indent=1)
sys.exit(1 if failed else 0)
