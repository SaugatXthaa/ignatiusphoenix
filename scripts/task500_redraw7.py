#!/usr/bin/env python3
"""Task 500: re-draw the 7 origin-502-blocked titles (Chione lane) in a later window,
observation-only on live 1.9.302. Reuses the Task-496/499 instruments verbatim.

The 7 blocked (Task 496 origin-502 window class, still blocked at Task 499, 24h+):
indices 0 Frieren, 1 Solo Leveling, 4 Spy x Family, 5 One Punch Man, 7 Dan Da Dan,
8 Oshi no Ko, 12 Mushoku Tensei. Positive control: index 2 Jujutsu Kaisen (delivered 5/5).

Subcommands:
  roster7   2 chione_resolve draws per blocked title + 1 JJK control (sandbox egress)
  render7 A|B|C  3 x /debug/source/atlantic rounds per blocked title (Render egress);
            chunk C also runs 1 control round on JJK
  report    combined verdict table
"""
import json, sys, time

sys.path.insert(0, '/home/z/my-project/phoenix-analysis/scripts')
import task496_chione_dub_sample as T496

BLOCKED = [0, 1, 4, 5, 7, 8, 12]
CONTROL = 2  # JJK
ROSTER_F = '/tmp/task500_roster7.json'
RENDER_F = '/tmp/task500_render7.jsonl'
T496.ROSTER_F = ROSTER_F
T496.RENDER_F = RENDER_F

CHUNKS = {'A': [0, 1, 4], 'B': [5, 7, 8], 'C': [12]}


def cmd_roster7():
    out = {}
    try:
        out = json.load(open(ROSTER_F))
    except Exception:
        pass
    for i in BLOCKED + [CONTROL]:
        t = T496.TITLES[i]
        draws = []
        n = 2 if i in BLOCKED else 1
        for _ in range(n):
            draws.append(T496.chione_resolve(t))
            time.sleep(1.0)
        best = max(draws, key=lambda d: d['dash'])
        out[str(i)] = {'title': t['title'], 'year': t['year'], 'tmdb': t['id'],
                       'draws': draws, 'roster': best,
                       'at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}
        tag = 'CONTROL' if i == CONTROL else 'blocked-set'
        print(f"[{i:2d}] {t['title'][:40]:42s} ({tag}) status={best['status']} dash={best['dash']} "
              f"orig={best['original']} dubs={best['dubs']} hardsubs={best['hardsubs']}")
        json.dump(out, open(ROSTER_F, 'w'), indent=1)
    unblocked = [i for i in BLOCKED if out[str(i)]['roster']['status'] == 200
                 and out[str(i)]['roster']['dash'] > 0]
    print(f"\nUNBLOCKED so far (roster level): {[T496.TITLES[i]['title'] for i in unblocked] or 'none'}")


def cmd_render7(chunk):
    ids = CHUNKS[chunk]
    rounds = 3
    if chunk == 'C':
        T496.render(ids, rounds=rounds)
        T496.render([CONTROL], rounds=1)  # positive control on Render egress
    else:
        T496.render(ids, rounds=rounds)


def cmd_report():
    try:
        ros = json.load(open(ROSTER_F))
    except Exception:
        ros = {}
    rounds = []
    try:
        with open(RENDER_F) as f:
            rounds = [json.loads(x) for x in f if x.strip()]
    except Exception:
        pass
    print(f"{'idx':>3s} {'title':40s} {'roster draws (status/dash)':30s} {'render chione bridged':26s} verdict")
    for i in BLOCKED + [CONTROL]:
        t = T496.TITLES[i]
        r = ros.get(str(i), {})
        draws = r.get('draws', [])
        ds = ','.join(f"{d['status']}/{d['dash']}" for d in draws) or '-'
        rr = [x for x in rounds if x.get('idx') == i]
        cb = ','.join(f"{x['chione']['bridged']}/{x['chione']['chosen']}" if x.get('chione') else '502' for x in rr) or '-'
        if i == CONTROL:
            verdict = 'control (expected delivered)'
        elif any(d['status'] == 200 and d['dash'] > 0 for d in draws):
            verdict = 'UNBLOCKED this window'
        else:
            verdict = 'STILL-BLOCKED (origin 502)'
        print(f"{i:>3d} {t['title'][:40]:40s} {ds:30s} {cb:26s} {verdict}")


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    arg = sys.argv[2] if len(sys.argv) > 2 else None
    if cmd == 'roster7':
        cmd_roster7()
    elif cmd == 'render7':
        cmd_render7(arg or 'A')
    elif cmd == 'report':
        cmd_report()
    else:
        print(__doc__)
