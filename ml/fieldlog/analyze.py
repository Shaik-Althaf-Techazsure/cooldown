"""Reads Cooldown Guard test logs from real phones and writes a report.

Each phone's log is one file from Guard tab -> Test log -> Send the log (cooldown-testlog-<phone>-<time>.jsonl.gz).
Put the files in one folder and run:

    python3 ml/fieldlog/analyze.py path/to/folder            # report on screen
    python3 ml/fieldlog/analyze.py path/to/folder --out report.md

Only the standard library. The log format is described in ml/fieldlog/README.md.
"""
import argparse
import gzip
import json
import os
import statistics
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

# What each Mark means in the tester guide (ml/fieldlog/README.md), and what we expect to see.
MARKS = {
    1: ('Phone at 30 cm, sitting upright', {'di': (27, 33)}),
    2: ('Phone at 50 cm', {'di': (45, 55)}),
    3: ('Phone at 20 cm (too close)', {'di': (17, 23)}),
    4: ('Head bent down, phone in the lap', {'ne': (30, 90)}),
    5: ('Phone at eye level, head straight', {'ne': (0, 15)}),
    6: ('10 slow blinks, one every 3 s', {'blinks': (9, 11)}),
    7: ('Looking away at a far wall', {'awayPct': (70, 100)}),
    8: ('Dim room', {}),
}
SINCE = None  # set by --since
FPS_FILES = []  # summary.json files from ml/perf/fps.py, merged into the game test section
ALL_CHECKS = []  # (log name, accuracy_check record) from every log, for the summary across testers
WINDOW = (5, 35)  # seconds after a Mark: time to close the notification shade, then 30 s of the task


def read(path):
    opener = gzip.open if path.endswith('.gz') else open
    events, bad = [], 0
    with opener(path, 'rt', encoding='utf-8', errors='replace') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                events.append(json.loads(line))
            except json.JSONDecodeError:
                bad += 1  # a line cut short when the phone ended the app; expected now and then
    events.sort(key=lambda e: e.get('t', 0))
    if SINCE:
        # SINCE is the phone's own clock time; the device line says how far that is from UTC.
        dev = next((e for e in events if e.get('ev') == 'device'), {})
        cut = (SINCE - datetime(1970, 1, 1)).total_seconds() * 1000 - (dev.get('tzMin') or 0) * 60_000
        kept = [e for e in events if e.get('t', 0) >= cut]
        if dev and not any(e.get('ev') == 'device' for e in kept):
            kept.insert(0, dev)  # keep the phone's details for the header
        events = kept
    return events, bad


def med(xs):
    xs = [x for x in xs if x is not None]
    return statistics.median(xs) if xs else None


def pct(xs, p):
    xs = sorted(x for x in xs if x is not None)
    if not xs:
        return None
    return xs[min(len(xs) - 1, int(round(p / 100 * (len(xs) - 1))))]


def mean(xs):
    xs = [x for x in xs if x is not None]
    return sum(xs) / len(xs) if xs else None


def f(x, nd=0, unit=''):
    if x is None:
        return '–'
    return f'{x:.{nd}f}{unit}'


class Clock:
    def __init__(self, tz_min):
        self.tz = timezone(timedelta(minutes=tz_min or 0))

    def __call__(self, t, with_date=False):
        d = datetime.fromtimestamp(t / 1000, self.tz)
        return d.strftime('%d %b %H:%M:%S' if with_date else '%H:%M:%S')


CUR = {'micro': True, 'sign': -1}  # set per log by cur_units()


def cur_units(rows):
    """Phones report the battery current in microamps or milliamps, and discharge as + or -. Decide once per log."""
    vals = [r['cur'] for r in rows if r.get('cur') not in (None, 0) and not r.get('chg')]
    CUR['micro'] = max((abs(v) for v in vals), default=0) > 20_000
    CUR['sign'] = -1 if statistics.median(vals or [-1]) < 0 else 1


def current_ma(rows):
    """Battery current in mA while not charging. A reading of the other sign means power was coming in (plugged in)."""
    raw = [abs(r['cur']) for r in rows if r.get('cur') and not r.get('chg') and r['cur'] * CUR['sign'] > 0]
    if not raw:
        return None
    m = statistics.median(raw)
    return m / 1000 if CUR['micro'] else m


def sessions(events):
    """Rows grouped by session id, with the start and end events."""
    out = {}
    for e in events:
        if e['ev'] == 'session_start':
            out[e.get('sid', e['t'])] = {'start': e, 'rows': [], 'end': None}
        elif e['ev'] == 's':
            sid = e.get('sid')
            if sid not in out:  # logs before session_start carried its sid: the start was logged a few ms later
                sid = next((k for k in out if sid is not None and abs(k - sid) < 5000), sid)
            if sid not in out:
                out[sid] = {'start': {'t': sid, 'pkg': '?', 'label': '?'}, 'rows': [], 'end': None}
            out[sid]['rows'].append(e)
        elif e['ev'] == 'session_end':
            if e.get('sid') in out:
                out[e['sid']]['end'] = e
                continue
            # older logs: the end belongs to the latest open session of that app
            for s in reversed(list(out.values())):
                if s['end'] is None and s['start'].get('pkg') == e.get('pkg'):
                    s['end'] = e
                    break
    return [s for _, s in sorted(out.items())]


def cpu_pct(rows, which=lambda r: True):
    used = total = 0
    for a, b in zip(rows, rows[1:]):
        dt = (b['t'] - a['t']) / 1000
        if 0.5 <= dt <= 3 and b.get('cpu') is not None and which(b):
            used += b['cpu']
            total += dt * 1000
    return 100 * used / total if total else None


def battery_per_hour(rows):
    rows = [r for r in rows if r.get('ba', -1) >= 0 and not r.get('chg')]
    if len(rows) < 2:
        return None
    hours = (rows[-1]['t'] - rows[0]['t']) / 3_600_000
    if hours < 0.25:
        return None
    return (rows[0]['ba'] - rows[-1]['ba']) / hours


def session_stats(s):
    rows = s['rows']
    cam = [r for r in rows if r.get('cam')]
    frames = sum(r.get('fr', 0) for r in cam)
    faces = sum(r.get('ff', 0) for r in cam)
    infs = [r.get('inf') for r in rows if r.get('inf') is not None]
    looking = [r for r in cam if r.get('ff', 0) > 0]
    # Seconds with the face in view, from each second's share of frames with a face.
    face_sec = sum(r['ff'] / r['fr'] for r in looking if r.get('fr'))
    blinks = sum(r.get('nb', 0) for r in looking)
    return {
        'min': (rows[-1]['t'] - rows[0]['t']) / 60_000 if len(rows) > 1 else 0,
        'camPct': 100 * len(cam) / len(rows) if rows else None,
        'fps': frames / len(cam) if cam else None,
        'facePct': 100 * faces / frames if frames else None,
        'inf50': med(infs), 'inf95': pct(infs, 95), 'cv50': med(r.get('cv') for r in cam),
        'luma': med(r.get('lu') for r in cam),
        'blink': 60 * blinks / face_sec if face_sec >= 60 else None, 'blinks': blinks, 'faceSec': face_sec,
        'charging': bool(rows) and all(r.get('chg') for r in rows),
        'tilt': med(r.get('ti') for r in looking),
        'blinkOpen': med(r.get('bo') for r in looking), 'blinkHi': med(r.get('bh') for r in looking),
        'blinkMin': med(r.get('bmn') for r in looking), 'blinkPeak': pct([r['bmx'] for r in looking if r.get('bmx') is not None], 95),
        'dist': med(r.get('di') for r in looking),
        'near': med(r.get('nr') for r in looking), 'neck': med(r.get('ne') for r in looking),
        'eyeEnd': rows[-1].get('pe') if rows else None, 'neckEnd': rows[-1].get('pn') if rows else None,
        'fatEnd': rows[-1].get('pf') if rows else None,
        'cpu': cpu_pct(rows), 'mA': current_ma(rows),
        'cpuFace': cpu_pct(rows, lambda r: r.get('cam') and r.get('fr') and r.get('ff', 0) >= r['fr'] * 0.8),
        'cpuNoFace': cpu_pct(rows, lambda r: r.get('cam') and r.get('fr') and not r.get('ff')),
        'cvLo': pct([r['cv'] for r in cam if r.get('cv') is not None], 10),
        'cvHi': pct([r['cv'] for r in cam if r.get('cv') is not None], 90), 'battPerHour': battery_per_hour(rows),
        'tempMax': max((r.get('bt') or 0 for r in rows), default=None),
        'thermalMax': max((r.get('th') or 0 for r in rows), default=None),
        'modes': Counter(r.get('gm') for r in rows),
        'rot': Counter(r.get('rot') for r in cam if r.get('ff')),
    }


def mark_windows(events, rows):
    out = []
    for m in (e for e in events if e['ev'] == 'mark'):
        lo, hi = m['t'] + WINDOW[0] * 1000, m['t'] + WINDOW[1] * 1000
        w = [r for r in rows if lo <= r['t'] <= hi]
        cam = [r for r in w if r.get('cam')]
        looking = [r for r in cam if r.get('ff', 0) > 0]
        frames = sum(r.get('fr', 0) for r in cam)
        out.append({
            'n': m.get('n'), 't': m['t'], 'rows': len(w), 'camRows': len(cam),
            'facePct': 100 * sum(r.get('ff', 0) for r in cam) / frames if frames else None,
            'di': med(r.get('di') for r in looking), 'nr': med(r.get('nr') for r in looking),
            'ne': med(r.get('ne') for r in looking), 'pi': med(r.get('pi') for r in looking),
            'ti': med(r.get('ti') for r in w), 'ya': med(r.get('ya') for r in looking),
            'blinks': sum(r.get('nb', 0) for r in w), 'partials': sum(r.get('np', 0) for r in w),
            'awayPct': 100 * sum(1 for r in cam if r.get('away')) / len(cam) if cam else None,
            'lu': med(r.get('lu') for r in cam),
            'fps': frames / len(cam) if cam else None,
        })
    return out


def check(v, rng):
    if v is None:
        return 'no reading'
    return 'ok' if rng[0] <= v <= rng[1] else f'expected {rng[0]}–{rng[1]}'


def report(path):
    events, bad = read(path)
    L = []
    if not events:
        return [f'## {os.path.basename(path)}', '', 'Empty log.', '']
    dev = next((e for e in events if e['ev'] == 'device'), {})
    clock = Clock(dev.get('tzMin'))
    rows = [e for e in events if e['ev'] == 's']
    cur_units(rows)
    flags = []

    name = f"{dev.get('maker', '?')} {dev.get('model', '?')}"
    L += [f'## {name}', '', f'File `{os.path.basename(path)}`: {len(events):,} lines'
          + (f', {bad} unreadable (cut short when the app was ended)' if bad else '')
          + f', {clock(events[0]["t"], True)} to {clock(events[-1]["t"], True)}.', '']
    if dev:
        L += ['| Phone | Build | Screen | Memory | Battery saver for Cooldown |', '|---|---|---|---|---|',
              f"| {name} ({dev.get('device', '')}), Android {dev.get('release')} (API {dev.get('sdk')}){', ' + dev['soc'] if dev.get('soc') else ''}"
              f" | Cooldown {dev.get('app')} ({'debug' if dev.get('debug') else 'release'})"
              f" | {dev.get('screen', '?')}, {dev.get('hz', '?')} Hz now, up to {dev.get('hzMax', '?')} Hz"
              f" | {dev.get('ramMb', '?')} MB RAM | {'ON: the phone may close the Guard' if dev.get('batteryOptimised') else 'off (good)'} |", '']
        if dev.get('batteryOptimised'):
            flags.append('Battery optimisation is on for Cooldown: the phone may stop the Guard in the background.')

    # ---- life of the Guard: starts, stops, kills, crashes ----
    life = [e for e in events if e['ev'] in ('service_start', 'stop', 'destroy', 'task_removed', 'exit', 'crash', 'error',
                                             'camera_lost', 'face_model', 'trim_memory', 'low_memory', 'guard_start',
                                             'guard_stop', 'pause', 'resume', 'log_on', 'log_off', 'rotation_found')]
    # The WebView's helper processes (names with ':') end all the time; only Cooldown's own process matters.
    helpers = [e for e in life if e['ev'] == 'exit' and ':' in str(e.get('process', ''))]
    life = [e for e in life if e not in helpers]
    first = events[0]['t']
    L += ['### What happened to the Guard', '']
    for e in life:
        ev = e['ev']
        if ev == 'exit':
            at = clock(e['at'], True) if e.get('at') else '?'
            before = e.get('at', 0) < first
            line = (f"Cooldown's process had ended at {at}{' (before this log)' if before else ''}: **{e.get('reason')}**"
                    f" ({e.get('desc') or 'no description'}), importance {e.get('importance')}"
                    + (f", {e['pssKb'] // 1024} MB in use" if e.get('pssKb') else ''))
            if not before and e.get('reason') in ('crash', 'crash_native', 'anr'):
                flags.append(f'The app crashed ({e.get("reason")}) at {at}: {e.get("desc")}')
            elif not before and e.get('reason') in ('low_memory', 'other', 'freezer', 'signaled', 'excessive_resource_usage'):
                flags.append(f'The phone ended Cooldown at {at} ({e.get("reason")}: {e.get("desc")}). If the Guard was on, it was killed.')
        elif ev == 'crash':
            line = f"**crash** in {e.get('thread')}: {e.get('error')}"
            flags.append(f"Crash: {e.get('error')}")
        elif ev == 'error':
            line = f"error in {e.get('where')}: {e.get('error')}" + (f" (×{e['count']})" if e.get('count') else '')
            flags.append(f"Error in {e.get('where')}: {e.get('error')}")
        elif ev == 'face_model':
            line = (f"face model loaded on the {(e.get('delegate') or 'cpu').upper()} in {e.get('ms')} ms"
                    + (f" (GPU not available: {e['gpuError']})" if e.get('gpuError') else '')
                    + (f" after the GPU failed: {e['fallback']}" if e.get('fallback') else '')
                    if e.get('ok') else f"**face model failed**: {e.get('error')}")
            if e.get('fallback'):
                flags.append('The GPU failed while reading faces; the Guard moved the face model to the CPU.')
            if not e.get('ok'):
                flags.append('The face model failed to load.')
        elif ev == 'camera_lost':
            line = f"camera lost: {e.get('why')}"
        elif ev == 'service_start':
            p = e.get('permissions', {})
            missing = [k for k, v in p.items() if not v]
            line = (f"Guard started: mode {e.get('mode')}, {len(e.get('apps', []))} apps"
                    + (f", **missing: {', '.join(missing)}**" if missing else '') + f", rotation offset {e.get('rotOffset')}")
        elif ev == 'rotation_found':
            line = f"face found with rotation {e.get('rotation')}° (offset {e.get('offset')}, phone turned {e.get('deviceDeg')}°)"
        elif ev == 'trim_memory':
            line = f"memory pressure, level {e.get('level')}"
        elif ev == 'guard_start':
            line = 'Start pressed' + ('' if e.get('ok') else f", but missing {e.get('missing')}")
        else:
            line = ev.replace('_', ' ')
        L.append(f"- {clock(e['t'], True)} · {line}")
    if not life:
        L.append('- nothing logged')
    if helpers:
        L.append(f'- ({len(helpers)} WebView helper processes ended; normal)')
    L.append('')

    # Silence: no line for over 3 minutes while the Guard was supposed to be on.
    alive, gaps = False, []
    for a, b in zip(events, events[1:]):
        if a['ev'] in ('service_start',):
            alive = True
        if a['ev'] in ('stop', 'destroy', 'guard_stop', 'log_off'):
            alive = False
        if alive and b['t'] - a['t'] > 180_000 and b['ev'] != 'service_start':
            gaps.append((a['t'], b['t']))
        if b['ev'] == 'service_start' and alive and b['t'] - a['t'] > 180_000:
            gaps.append((a['t'], b['t']))
            flags.append(f"The Guard went silent at {clock(a['t'], True)} and started again at {clock(b['t'], True)} with no stop in between: the phone probably killed it.")
    if gaps:
        L += ['Silent stretches while the Guard was on (no line for 3+ minutes; normal while the screen is off, a warning sign while it is on):', '']
        for a, b in gaps[:15]:
            L.append(f'- {clock(a, True)} → {clock(b, True)} ({(b - a) / 60000:.0f} min)')
        L.append('')

    # ---- sessions ----
    ss = sessions(events)
    L += ['### Sessions in watched apps', '']
    if ss:
        L += ['| Start | App | Min | Ended | Camera on | fps | Face seen | Model ms (p50/p95) | Light | Blinks/min | Distance | Too close | Neck | Eye/Neck/Tired at end | CPU | Battery | Max temp |',
              '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|']
        for s in ss:
            st = session_stats(s) if s['rows'] else None
            start = s['start']
            end = s['end'] or {'why': 'no end logged'}
            if not st:
                L.append(f"| {clock(start['t'])} | {start.get('label')} | – | {end.get('why')} | no rows | | | | | | | | | | | | |")
                continue
            batt = 'charging' if st['charging'] else f"{st['mA']:.0f} mA" if st['mA'] else '–'
            if st['battPerHour'] is not None:
                batt += f", {st['battPerHour']:.0f}%/h"
            L.append(f"| {clock(start['t'])} | {start.get('label')} | {st['min']:.1f} | {end.get('why')} | {f(st['camPct'], 0, '%')}"
                     f" | {f(st['fps'], 1)} | {f(st['facePct'], 0, '%')} | {f(st['inf50'])}/{f(st['inf95'])}"
                     f" | {f(st['luma'])} | {f(st['blink']) if st['blink'] is not None else f"{st['blinks']} in {st['faceSec']:.0f} s"} | {f(st['dist'], 0, ' cm')} | {f(st['near'], 0, '%')} | {f(st['neck'], 0, '°')}"
                     f" | {f(st['eyeEnd'])}/{f(st['neckEnd'])}/{f(st['fatEnd'])} | {f(st['cpu'], 0, '%')} | {batt} | {f(st['tempMax'], 1, '°C')} |")
            if st['cpu'] is not None and st['cpu'] > 60 and st['min'] >= 0.5:
                split = ''
                if st['cpuFace'] is not None and st['cpuNoFace'] is not None:
                    split = f" {st['cpuFace']:.0f}% in seconds with a face in view, {st['cpuNoFace']:.0f}% without."
                if st['cvLo'] is not None and st['cvHi'] is not None and st['cvHi'] > 1.8 * st['cvLo']:
                    split += (f" Turning a frame into RGB took {st['cvLo']:.0f} to {st['cvHi']:.0f} ms for the same work, so the phone moved"
                              " the Guard between its fast and slow cores: on a slow core the same work counts as more CPU time.")
                flags.append(f"{start.get('label')} at {clock(start['t'])}: the Guard used {st['cpu']:.0f}% of one CPU core"
                             f" ({Counter(r.get('gm') for r in s['rows']).most_common(1)[0][0]} mode).{split}")
            if st['tilt'] is not None and st['tilt'] > 70 and st['min'] >= 0.5:
                flags.append(f"{start.get('label')} at {clock(start['t'])}: the phone was nearly flat and facing up (tilt {st['tilt']:.0f}°)."
                             " The neck reading assumes you sit up looking down at it. (Builds before 17 Dec 14:00 also read a"
                             " phone held above the face, lying back, as flat.)")
            if st['min'] >= 2:
                if st['facePct'] is not None and st['facePct'] < 50:
                    flags.append(f"{start.get('label')} at {clock(start['t'])}: the face was found in only {st['facePct']:.0f}% of frames.")
                if st['fps'] is not None and st['fps'] < 5:
                    flags.append(f"{start.get('label')} at {clock(start['t'])}: only {st['fps']:.1f} frames a second while the camera was on.")
                if st['inf95'] is not None and st['inf95'] > 90:
                    flags.append(f"{start.get('label')} at {clock(start['t'])}: the face model took {st['inf95']:.0f} ms (p95) a frame.")
                if st['luma'] is not None and st['luma'] < 40:
                    flags.append(f"{start.get('label')} at {clock(start['t'])}: the room was dark (light {st['luma']:.0f}/255).")
                if st['thermalMax'] and st['thermalMax'] >= 3:
                    flags.append(f"{start.get('label')} at {clock(start['t'])}: the phone reached thermal level {st['thermalMax']} (severe or worse).")
                if st['dist'] is not None and not 15 <= st['dist'] <= 90:
                    flags.append(f"{start.get('label')} at {clock(start['t'])}: median distance {st['dist']:.0f} cm looks wrong.")
                if st['blink'] is not None and not 2 <= st['blink'] <= 45:
                    flags.append(f"{start.get('label')} at {clock(start['t'])}: {st['blink']:.0f} blinks a minute looks wrong.")
        L.append('')
        modes = Counter()
        rots = Counter()
        for s in ss:
            if s['rows']:
                st = session_stats(s)
                modes.update(st['modes'])
                rots.update(st['rot'])
        cvs = [session_stats(s)['cv50'] for s in ss if s['rows']]
        cvs = [c for c in cvs if c is not None]
        if cvs:
            L.append(f'Turning each camera frame into RGB took {med(cvs):.1f} ms (median over sessions).')
        if modes:
            L.append('Camera modes over all session seconds: ' + ', '.join(f'{k} {v}' for k, v in modes.most_common()))
        for s in ss:
            if s['rows']:
                st = session_stats(s)
                if st['blinkPeak'] is not None:
                    L.append(f"Blink score in {s['start'].get('label')} at {clock(s['start']['t'])}: eyes open about {f(st['blinkMin'], 2)}"
                             f" (followed level {f(st['blinkOpen'], 2)}), a blink must reach {f(st['blinkHi'], 2)}; the highest score in a second"
                             f" reached {f(st['blinkPeak'], 2)} (p95).")
        if rots:
            L.append('Frame rotation when a face was found: ' + ', '.join(f'{k}° ×{v}' for k, v in rots.most_common()))
        cam = next((e for e in events if e['ev'] == 'camera'), None)
        if cam:
            L.append(f"Camera {cam.get('id')}: {cam.get('w')}×{cam.get('h')}, sensor turned {cam.get('sensorDeg')}°, "
                     f"fps range {cam.get('fpsRange')}, focal {cam.get('focalPx')} px (used {cam.get('focalUsed')}), face priority {cam.get('facePriority')}")
        L.append('')
    else:
        L += ['No sessions. Open one of the watched apps with the Guard on.', '']

    # ---- the scripted checks (Marks) ----
    mw = mark_windows(events, rows)
    if mw:
        L += ['### Scripted checks (Marks)', '',
              f'Each row covers {WINDOW[0]}–{WINDOW[1]} s after the Mark. The meaning of each Mark is the tester guide\'s.', '',
              '| Mark | Time | Task | Face seen | Distance | Too close | Neck | Head pitch | Phone tilt | Blinks (partial) | Looking away | Light | Check |',
              '|---|---|---|---|---|---|---|---|---|---|---|---|---|']
        for m in mw:
            task, expect = MARKS.get(m['n'], ('(not in the guide)', {}))
            verdict = '; '.join(f'{k}: {check(m.get(k), rng)}' for k, rng in expect.items()) or '–'
            if not m['camRows']:
                verdict = 'camera off during the check'
            L.append(f"| {m['n']} | {clock(m['t'])} | {task} | {f(m['facePct'], 0, '%')} | {f(m['di'], 0, ' cm')} | {f(m['nr'], 0, '%')}"
                     f" | {f(m['ne'], 0, '°')} | {f(m['pi'], 0, '°')} | {f(m['ti'], 0, '°')} | {m['blinks']} ({m['partials']})"
                     f" | {f(m['awayPct'], 0, '%')} | {f(m['lu'])} | {verdict} |")
        L.append('')

    # ---- accuracy checks (ruler, buzz and posture: AccuracyCheck.java) ----
    checks = [e for e in events if e['ev'] == 'accuracy_check']
    steps = [e for e in events if e['ev'] in ('check_tap', 'check_start', 'check_step', 'check_retry', 'check_skip', 'check_end', 'check_only_stop')]
    if checks or steps:
        L += ['### Accuracy checks', '',
              'Distance against a ruler at 30 and 20 cm, with the phone\'s lens data alone. The two holds check each other: '
              '30 cm must read 1.5 times 20 cm whatever the lens, so a ratio far from 1.5 means a hold was off. '
              'Blinks against 10 buzzes. Neck: a level head, then looking down.', '',
              '| Time | At 30 cm read | At 20 cm read | Ratio (1.5) | Holds agree | Error at 20, lens | Scale set | Error at 20 after | Blinks on cue | Part-way | Extra | Neck drop | Retries |',
              '|---|---|---|---|---|---|---|---|---|---|---|---|---|']
        for e in checks:
            ALL_CHECKS.append((os.path.basename(path), e))
            far, near = e.get('far'), e.get('near')
            ratio = e.get('ratio') if e.get('ratio') is not None else (far / near if far and near else None)
            agree = e.get('distOk') if 'distOk' in e else (ratio is not None and abs(ratio - 1.5) <= 0.225)
            drop = e.get('neckDrop') if e.get('neckDrop') is not None else (
                e['neckDown'] - e['neckUp'] if e.get('neckUp') is not None and e.get('neckDown') is not None else None)
            scale = e.get('scale') if agree else None
            L.append(f"| {clock(e['t'])} | {f(far, 1, ' cm')} | {f(near, 1, ' cm')} | {f(ratio, 2)} | {'yes' if agree else '**no**'}"
                     f" | {f(e.get('nearErrRaw'), 1, ' cm')} | {f(scale, 3)} | {f(e.get('nearErr') if agree else None, 1, ' cm')}"
                     f" | {e.get('hits')}/{e.get('cues')} | {e.get('partialHits')} | {e.get('extraBlinks')}"
                     f" | {f(drop, 0, '°')}{'' if e.get('neckOk') else ' (no)'} | {e.get('retries')} |")
        for e in checks:
            if e.get('delays') is not None:
                d = e['delays']
                pk = e.get('peaks') or []
                L.append(f"- Blinks at {clock(e['t'])}: ms from each buzz to a full blink "
                         + ', '.join('miss' if x is None or x < 0 else str(x) for x in d)
                         + (f"; highest eye closure after each buzz {', '.join(f(x, 2) for x in pk)} (a full blink needs {f(e.get('blinkHi'), 2)})" if pk else ''))
                missed = [i for i, x in enumerate(d) if x is None or x < 0]
                lost = [i + 1 for i in missed if i < len(pk) and pk[i] is not None and e.get('blinkHi') is not None and pk[i] >= e['blinkHi']]
                if lost:
                    flags.append(f"Buzz {', '.join(map(str, lost))}: the eyes closed past the threshold but no blink was counted. Look at the blink timing rules.")
            if e.get('pitchUp') is not None:
                L.append(f"- Neck at {clock(e['t'])}: level head = face pitch {f(e.get('pitchUp'))}° + phone lean {f(e.get('tiltUp'))}°; "
                         f"looking down = {f(e.get('pitchDown'))}° + {f(e.get('tiltDown'))}°. "
                         f"The in-app calibration's zero was {f((e.get('calPitch0') or 0) + (e.get('calTilt0') or 0))}°.")
        for e in steps:
            ev = e['ev']
            if ev == 'check_tap':
                line = f"check button tapped ({'Guard on' if e.get('guardOn') else 'Guard off'})" + ('' if e.get('ok') else f": blocked, {e.get('why')}")
            elif ev == 'check_only_stop':
                line = 'the Guard, started only for the check, stopped again'
            elif ev == 'check_start':
                line = f"check started (lens focal {f(e.get('lensFocal'), 1)} px, old scale {f(e.get('oldScale'), 3)})"
            elif ev == 'check_end':
                line = f"check stopped at step {e.get('step')}: {e.get('why')}"
            elif ev == 'check_skip':
                line = f"step {e.get('step')} skipped"
            else:
                stats = f" (n {e.get('n')}, p10 {f(e.get('p10'), 1)}, median {f(e.get('p50'), 1)}, p90 {f(e.get('p90'), 1)})" if e.get('n') else ''
                line = (f"step {e.get('step')} done{stats}" if ev == 'check_step'
                        else f"step {e.get('step')} asked again: {e.get('why') or 'face not seen'}{stats}")
            L.append(f"- {clock(e['t'])} · {line}")
        L.append('')
        for e in checks:
            far, near = e.get('far'), e.get('near')
            agree = e.get('distOk') if 'distOk' in e else (far and near and abs(far / near - 1.5) <= 0.225)
            if far and near and not agree:
                flags.append(f"Accuracy check at {clock(e['t'])}: the 30 and 20 cm holds disagree (ratio {far / near:.2f}, want 1.5): one was off. "
                             'Its distance figures cannot be used.')
            ne = e.get('nearErr')
            if agree and ne is not None and abs(ne) > 3:
                flags.append(f'After the accuracy check, distance at 20 cm was still {abs(ne):.1f} cm off: check how the ruler was held.')
            if e.get('cues') and e.get('hits', 0) < 0.7 * e['cues']:
                flags.append(f"The blink counter caught {e.get('hits')} of {e.get('cues')} blinks on cue: look at the light and the blink thresholds.")
            if e.get('neckUp') is not None and e.get('neckDown') is not None and not e.get('neckOk'):
                flags.append('Neck angle barely changed between eye level and looking down in the accuracy check.')

    # ---- game performance test (PerfTest.java; frame rate from ml/perf/fps.py) ----
    perf_ev = [e for e in events if e['ev'] in ('perf_tap', 'perf_start', 'perf_phase', 'perf_end', 'perf_refused')]
    results = [e for e in events if e['ev'] == 'perf_result']
    psamples = [e for e in events if e['ev'] == 'perf_sample']
    if perf_ev or results:
        THERM = ['normal', 'light', 'moderate', 'severe', 'critical', 'emergency', 'shutdown']
        L += ['### Game performance test', '',
              'The Guard off for 3 minutes, on for 6, off for 3, while a watched game is played; one minute of warm-up first. '
              'The off phases either side cancel a phone warming up steadily. Samples every 2 s; only those with the game on '
              'screen, and not in the first 10 s of a phase, count. CPU is Cooldown\'s own, as % of one core.', '']
        for e in perf_ev:
            what = {'perf_tap': lambda e: f"test button: {'start' if e.get('start') else 'stop'}" + ('' if e.get('ok') else f", blocked ({e.get('why')})"),
                    'perf_start': lambda e: f"test started: mode {e.get('mode')}, {'plugged in' if e.get('plugged') else 'on battery'} at {e.get('level')}%, battery {f(e.get('capMah'), 0, ' mAh')}",
                    'perf_phase': lambda e: f"phase: {e.get('phase')}",
                    'perf_end': lambda e: f"test stopped early: {e.get('why')}",
                    'perf_refused': lambda e: f"test refused: {e.get('why')}"}[e['ev']](e)
            L.append(f"- {clock(e['t'])} · {what}")
        L.append('')
        if psamples:
            by = {}
            for e in psamples:
                by.setdefault(e.get('ph'), []).append(e)
            L += ['| Phase | Samples | Counted | Game on screen | Camera on | Battery mA (median) | Cooldown CPU | Battery °C | Heat status |',
                  '|---|---|---|---|---|---|---|---|---|']
            micro = max((abs(e.get('cur') or 0) for e in psamples), default=0) > 20_000
            for ph in ('warmup', 'off1', 'on', 'off2'):
                rows = by.get(ph, [])
                if not rows:
                    continue
                cur = [abs(e['cur']) / (1000 if micro else 1) for e in rows if e.get('ok') and e.get('cur') and not e.get('plug')]
                cpu = [e['cpu'] for e in rows if e.get('ok') and e.get('cpu') is not None]
                bt = [e['bt'] for e in rows if e.get('ok') and e.get('bt') is not None]
                L.append(f"| {ph} | {len(rows)} | {sum(1 for e in rows if e.get('ok'))} | {100 * sum(1 for e in rows if e.get('game')) / len(rows):.0f}%"
                         f" | {100 * sum(1 for e in rows if e.get('cam')) / len(rows):.0f}% | {f(med(cur), 0) if cur else '–'}"
                         f" | {f(sum(cpu) / len(cpu), 1, '%') if cpu else '–'} | {f(sum(bt) / len(bt), 1) if bt else '–'}"
                         f" | {THERM[max(e.get('th') or 0 for e in rows)]} |")
            L.append('')
        for r in results:
            on, off = r.get('on') or {}, r.get('off') or {}
            L.append(f"**Result at {clock(r['t'])}** (mode {r.get('mode')}): {off.get('n', 0) * 2 / 60:.1f} min of play counted with the Guard off, "
                     f"{on.get('n', 0) * 2 / 60:.1f} min on.")
            if r.get('batteryOk'):
                L.append(f"- Battery: {f(off.get('ma'), 0)} mA off, {f(on.get('ma'), 0)} mA on: **{f(r.get('extraMa'), 0, ' mA')} "
                         f"± {f(r.get('extraMaSe'), 0)}** ({f(r.get('extraPct'), 1, '%')}), {f(r.get('extraPerHourPct'), 1, '%')} of a full "
                         f"battery per hour of play. Power {f(off.get('mw'), 0)} mW off, {f(on.get('mw'), 0)} mW on.")
            else:
                L.append('- Battery: ' + ('not valid, the phone was plugged in.' if r.get('plugged') else 'too little play to compare.'))
            L.append(f"- Cooldown CPU: {f(off.get('cpu'), 1, '%')} off, {f(on.get('cpu'), 1, '%')} on (of one core).")
            L.append(f"- Battery temperature: {f(off.get('temp'), 1, ' °C')} off, {f(on.get('temp'), 1, ' °C')} on; heat status at most "
                     f"{THERM[max(on.get('thermalMax') or 0, off.get('thermalMax') or 0)]}.")
            if r.get('plugged'):
                flags.append('The game test ran plugged in: its battery figures are not valid. Run it once unplugged.')
            if r.get('batteryOk') and r.get('extraMaSe') and r.get('extraMa') is not None and abs(r['extraMa']) < 2 * r['extraMaSe']:
                flags.append('The Guard\'s battery cost is within the noise of the game\'s own draw: a longer test would pin it down.')
        L.append('')
        for path_ in FPS_FILES:
            try:
                with open(path_, encoding='utf-8') as fh:
                    fs = json.load(fh)
            except (OSError, ValueError):
                continue
            ph = fs.get('phases', {})
            on, off = ph.get('on', {}), ph.get('off', {})
            L += [f"Frame rate from the computer ({os.path.basename(os.path.dirname(os.path.abspath(path_)))}, {fs.get('meta', {}).get('game') or 'the game'}):", '',
                  '| | Guard off (both) | Guard on | Change |', '|---|---|---|---|']
            for label, k, d, u in (('Average fps', 'fps', 1, ''), ('1% low fps', 'low1', 1, ''), ('Slow frames', 'slowPct', 2, '%'),
                                   ('Game CPU', 'gameCpu', 1, '%'), ('Cooldown CPU', 'cooldownCpu', 1, '%'), ('GPU clock', 'gpuMhz', 0, ' MHz'),
                                   ('Skin temperature', 'skinC', 1, ' °C')):
                a, b = on.get(k), off.get(k)
                ch = '–' if a is None or b is None else f'{a - b:+.{d}f}{u}' + (f' ({100 * (a - b) / b:+.1f}%)' if k in ('fps', 'low1') and b else '')
                L.append(f"| {label} | {f(b, d, u)} | {f(a, d, u)} | {ch} |")
            L.append('')
            if fs.get('fpsChangePct') is not None and fs['fpsChangePct'] < -5:
                flags.append(f"The game ran {abs(fs['fpsChangePct']):.1f}% slower with the Guard on: look at the face model's GPU use.")

    # ---- nudges, limits, breaks, labels ----
    nud = [e for e in events if e['ev'] in ('nudge', 'nudge_result', 'limit_card', 'limit_choice', 'too_close', 'break_start',
                                            'break_end', 'checkin_sent', 'label', 'label_skipped', 'demo_card', 'demo_choice', 'warm')]
    L += ['### Nudges, limits, breaks and check-ins', '']
    for e in nud:
        ev = e['ev']
        if ev == 'nudge':
            line = f"nudge **{e.get('action')}** (strain {f(e.get('strain'))}, eye/neck/tired {f(e.get('eye'))}/{f(e.get('neck'))}/{f(e.get('fatigue'))}, break due in {f(e.get('minPred'))} min, {f(e.get('minOn'), 1)} min on): {e.get('why')}"
        elif ev == 'nudge_result':
            line = f"→ {'**taken**' if e.get('taken') else 'not taken'} ({e.get('how')}, after {f(e.get('afterSec'))} s)"
        elif ev == 'limit_card':
            line = f"limit card: {f(e.get('minToday'))} of {e.get('limit')} min"
        elif ev == 'limit_choice':
            line = f"→ chose {e.get('choice')}"
        elif ev == 'too_close':
            line = f"too close: {f(e.get('dist'))} cm, {f(e.get('nearPct'))}% of the last minute"
        elif ev == 'break_start':
            line = f"break started ({e.get('from')})"
        elif ev == 'break_end':
            how = ('finished' if e.get('done') else
                   f"ended with the session, {e.get('left')} s left" if e.get('why') == 'session_end' else
                   f"skipped with {e.get('left')} s left")
            line = f"break {how}, {e.get('waitSec')} s waiting for the eyes to look away"
            if e.get('outSec'):
                line += f", {e.get('outSec')} s counted away from the app or with the screen off"
        elif ev == 'checkin_sent':
            line = f"eye check-in sent after {f(e.get('min'))} min"
        elif ev == 'label':
            line = f"**label** {e.get('kind')}: target {f(e.get('target'))}, model said {f(e.get('predicted'))} ({f(e.get('ageMin'))} min after the session)"
        elif ev == 'label_skipped':
            line = f"label skipped: {e.get('why')}"
        elif ev == 'warm':
            line = f"warm filter {'on' if e.get('on') else 'off'}"
        else:
            line = ev.replace('_', ' ') + (f" ({e.get('choice')})" if e.get('choice') else '')
        L.append(f"- {clock(e['t'])} · {line}")
    if not nud:
        L.append('- none')
    taken = [e for e in events if e['ev'] == 'nudge_result']
    if taken:
        L += ['', f"Nudges: {len(taken)}, taken {sum(1 for e in taken if e.get('taken'))}. By kind: "
              + ', '.join(f"{k} {sum(1 for e in taken if e.get('action') == k and e.get('taken'))}/{sum(1 for e in taken if e.get('action') == k)}"
                          for k in sorted({e.get('action') for e in taken}))]
    L.append('')

    # ---- health ----
    hl = [e for e in events if e['ev'] == 'health']
    if hl:
        on_screen = [e for e in hl if e.get('screen') and not e.get('paused')]
        fg_null = sum(e.get('fgNull', 0) for e in on_screen)
        fg_all = sum(e.get('fgNull', 0) + e.get('fgOther', 0) + e.get('fgWatched', 0) for e in on_screen)
        lag = [e.get('tickLagMaxMs', 0) for e in on_screen]
        L += ['### Health (once a minute)', '',
              f"- Memory: {f(max(e.get('pssKb', 0) for e in hl) / 1024)} MB at most (PSS), Java heap up to {f(max(e.get('javaKb', 0) for e in hl) / 1024)} MB",
              f"- The once-a-second loop with the screen on: worst delay {f(max(lag) if lag else None)} ms",
              f"- App in front unknown: {fg_null} of {fg_all} checks with the screen on"
              + (f" ({100 * fg_null / fg_all:.0f}%)" if fg_all else ''), '']
        if lag and max(lag) > 5000:
            flags.append(f'The Guard\'s loop stalled for {max(lag) / 1000:.0f} s with the screen on (the phone may be throttling it).')
        if fg_all and fg_null / fg_all > 0.5:
            flags.append('Usage access often could not tell which app was in front: check Usage access on this phone.')

    watched = sum(session_stats(s)['min'] for s in ss if s['rows'])
    if watched < 10:
        flags.append(f'Only {watched:.1f} min in watched apps: too little to judge nudges, StrainNet or battery. Aim for 20–30 min a session.')
    if not any(e['ev'] in ('mark', 'accuracy_check') for e in events):
        flags.append('No accuracy check or Mark checks in this log, so distance, neck and blinks are not checked against a ruler. '
                     'Run the accuracy check in the Guard tab.')
    if ss and all(session_stats(s)['charging'] for s in ss if s['rows']):
        flags.append('The phone was charging in every session: no battery-drain reading. Test one session unplugged.')

    L += ['### Flags', '']
    L += [f'- {x}' for x in dict.fromkeys(flags)] or ['- none']
    L.append('')
    return L


def check_summary():
    """Accuracy across every check in every log: the figures to quote, with how many checks they rest on."""
    if not ALL_CHECKS:
        return []
    cs = [e for _, e in ALL_CHECKS]

    def agree(e):
        if 'distOk' in e:
            return e['distOk']
        return bool(e.get('far') and e.get('near') and abs(e['far'] / e['near'] - 1.5) <= 0.225)

    good = [e for e in cs if agree(e)]
    raw30 = [abs(e['farErrRaw']) for e in good if e.get('farErrRaw') is not None]
    raw20 = [abs(e['nearErrRaw']) for e in good if e.get('nearErrRaw') is not None]
    cor20 = [abs(e['nearErr']) for e in good if e.get('nearErr') is not None]
    web30 = [abs(e['webFarErr']) for e in good if e.get('webFarErr') is not None]
    cues = sum(e.get('cues') or 0 for e in cs)
    hits = sum(e.get('hits') or 0 for e in cs)
    part = sum(e.get('partialHits') or 0 for e in cs)
    neck = [e for e in cs if e.get('neckUp') is not None and e.get('neckDown') is not None]
    phones = len({name for name, _ in ALL_CHECKS})
    L = ['## Accuracy across all checks', '',
         f'{len(cs)} check{"s" if len(cs) != 1 else ""} from {phones} log{"s" if phones != 1 else ""}; '
         f'{len(good)} with distance holds that agree (only those count for distance). Errors are absolute, in cm: median, and worst.', '',
         '| Measure | Checks | Median | Worst |', '|---|---|---|---|']
    for label, xs in (('Distance at 30 cm, phone lens only', raw30), ('Distance at 30 cm, in-app calibration', web30),
                      ('Distance at 20 cm, phone lens only', raw20), ('Distance at 20 cm, after the check (held-out)', cor20)):
        if xs:
            L.append(f'| {label} | {len(xs)} | {f(med(xs), 1)} | {f(max(xs), 1)} |')
    if cues:
        L.append(f'| Blinks caught on cue | {len(cs)} | {100 * hits / cues:.0f}% ({hits}/{cues}) | {part} more only part-way |')
    if neck:
        ok = sum(1 for e in neck if e.get('neckOk'))
        d = [e['neckDown'] - e['neckUp'] for e in neck]
        L.append(f'| Neck: looking down reads at least 15° more than a level head | {len(neck)} | {ok}/{len(neck)} | median change {f(med(d), 0)}° |')
    L += ['', 'One person with one ruler is a check, not a study: quote these with the number of checks behind them.', '']
    return L


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('paths', nargs='+', help='log files or folders')
    ap.add_argument('--out', help='write the report to this Markdown file')
    ap.add_argument('--since', help="only what happened from this time on the phone's clock, e.g. '2026-12-17 14:44'"
                    ' (to leave out runs of an older build)')
    ap.add_argument('--fps', action='append', default=[], help='summary.json from ml/perf/fps.py, to add the frame rate')
    a = ap.parse_args()
    FPS_FILES.extend(a.fps)
    global SINCE
    if a.since:
        try:
            SINCE = datetime.strptime(a.since, '%Y-%m-%d %H:%M')
        except ValueError:
            sys.exit("--since takes a date and time like '2026-12-17 14:44'.")
    files = []
    for p in a.paths:
        if os.path.isdir(p):
            files += sorted(os.path.join(p, n) for n in os.listdir(p) if n.endswith(('.jsonl', '.jsonl.gz')))
        else:
            files.append(p)
    if not files:
        sys.exit('No .jsonl or .jsonl.gz files found.')
    lines = ['# Cooldown Guard field test', '']
    for p in files:
        lines += report(p)
    lines += check_summary()
    text = '\n'.join(lines)
    if a.out:
        with open(a.out, 'w', encoding='utf-8') as fh:
            fh.write(text + '\n')
        print(f'Wrote {a.out} ({len(files)} log{"s" if len(files) > 1 else ""}).')
    else:
        print(text)


if __name__ == '__main__':
    main()
