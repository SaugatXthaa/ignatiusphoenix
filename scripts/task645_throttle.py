#!/usr/bin/env python3
# Task 645 — 0.1-CPU pin EMULATION (the honest adaptation).
# This sandbox exposes cgroup v1 with a READ-ONLY /sys/fs/cgroup (no child
# cgroup can be created) and cpulimit cannot be installed (no dpkg root), so
# the user-ordered 0.1-CPU pin is emulated with the cpulimit algorithm:
# SIGSTOP/SIGCONT the whole process GROUP on a 10ms-run / 90ms-stop cycle per
# 100ms — the EXACT granularity of cgroup v2 `cpu.max "10000 100000"`
# (quota 10ms per 100ms period = 0.1 CPU). Group-wide (kill(-PGID)) so the
# spawned node process group — main isolate, worker_threads, any descendant
# processes — throttles together, which is also what a cgroup quota on the
# process would do. SIGSTOP stops ALL threads at once (both isolates).
# Wall-stall evidence comes from the server's OWN loopLag/loopStallRecent
# watchdog (500ms tick); the V8 cpu-prof sampler does not sample while
# SIGSTOPped, so profile self-times reflect only the running slices — i.e.
# "who burns the CPU when it runs", exactly the attribution question.
# Usage: python3 task645_throttle.py <pgid> [runPercent=10]
import os, signal, sys, time

pgid = int(sys.argv[1])
run_pct = float(sys.argv[2]) if len(sys.argv) > 2 else 10.0
period_s = 0.100
run_s = period_s * (run_pct / 100.0)

while True:
    t0 = time.monotonic()
    try:
        os.kill(-pgid, signal.SIGCONT)
    except ProcessLookupError:
        sys.exit(0)
    while time.monotonic() - t0 < run_s:
        time.sleep(0.001)
    try:
        os.kill(-pgid, signal.SIGSTOP)
    except ProcessLookupError:
        sys.exit(0)
    while time.monotonic() - t0 < period_s:
        time.sleep(0.001)
