#!/usr/bin/env python3
"""Records a game's real frame rate during Cooldown's game performance test, from a computer over USB.

Android does not let one app read another app's frame rate, so this runs on a computer with the phone attached by adb.
It follows the test's phases (Guard off, on, off) from Cooldown's log lines, and every half second reads, from Android's
compositor, the exact time each of the game's frames reached the screen. Every 2 seconds it also reads how much CPU the
game and Cooldown used, the GPU clock and the phone's skin temperature. Nothing on the phone is changed.

    python3 ml/perf/fps.py --out ~/cooldown-work/perf/run1
    then tap "Run the game test" in Cooldown's Guard tab, open the game and play until the phone buzzes 3 times.

With the cable in, battery figures are not valid (the charger feeds the phone): frame rate, CPU and heat are.
Writes frames.csv, samples.csv, summary.json and fps.md (and fps.png if matplotlib is installed) to --out.

    python3 ml/perf/fps.py --selftest     checks the arithmetic on made-up frames.
"""
import argparse
import csv
import json
import os
import queue
import re
import statistics
import subprocess
import sys
import threading
import time

TAG = 'CooldownPerf'
SETTLE_S = 10  # as in PerfTest.java: the first 10 s of each phase are left out
PHASES = ('warmup', 'off1', 'on', 'off2')
NO_PRESENT = (0, 9223372036854775807)
CLK_TCK = 100


class Adb:
    def __init__(self, adb, serial):
        self.base = [adb] + (['-s', serial] if serial else [])

    def sh(self, cmd, timeout=10):
        r = subprocess.run(self.base + ['shell', cmd], capture_output=True, text=True, timeout=timeout)
        return r.stdout

    def logcat(self, since):
        return subprocess.Popen(self.base + ['logcat', '-v', 'epoch', '-T', since, '-s', f'{TAG}:I'],
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)


def focused_package(adb):
    m = re.search(r'mCurrentFocus=Window\{\S+ \S+ ([\w.]+)/', adb.sh('dumpsys window | grep -m1 mCurrentFocus'))
    return m.group(1) if m else None


def layers_for(adb, pkg):
    """The package's buffer layers: SurfaceView (where games draw) first, then its window layers."""
    out = []
    for line in adb.sh('dumpsys SurfaceFlinger --list').splitlines():
        name = re.sub(r'^RequestedLayerState\{', '', line.strip())
        name = re.sub(r' (parentId|z)=.*$', '', name).rstrip('}')
        if pkg in name and (name.startswith('SurfaceView') or name.startswith('VRI-')) and 'Background' not in name:
            out.append(name)
    out.sort(key=lambda n: (not n.startswith('SurfaceView'), n))
    return out[:4]


def parse_latency(text):
    """Present times (ns) of the frames in one `dumpsys SurfaceFlinger --latency` answer."""
    out = []
    for line in text.splitlines()[1:]:
        p = line.split()
        if len(p) == 3:
            t = int(p[1])
            if t not in NO_PRESENT:
                out.append(t)
    return out


def proc_cpu(text):
    """utime + stime ticks from /proc/<pid>/stat, or None."""
    p = text.rsplit(')', 1)[-1].split()
    try:
        return int(p[11]) + int(p[12])
    except (IndexError, ValueError):
        return None


def skin_temp(text):
    seen = False
    for line in text.splitlines():
        if line.startswith('Current temperatures from HAL'):
            seen = True
        elif seen and 'mType=3' in line and 'VIRTUAL-SKIN,' in line:
            m = re.search(r'mValue=([\d.]+)', line)
            return float(m.group(1)) if m else None
    return None


# ---------- the arithmetic ----------

def pct(xs, p):
    if not xs:
        return None
    s = sorted(xs)
    k = (len(s) - 1) * p / 100
    f = int(k)
    return s[f] + (s[min(f + 1, len(s) - 1)] - s[f]) * (k - f)


def frame_stats(frames, seconds):
    """frames: present times (ns) of one phase, from the game's main layer; seconds: how long the game was in front.
    Mean fps over that time; per-second median; 1% low (the 99th percentile frame time, as fps); slow frames (over 1.5
    times the usual frame time). Gaps over 1 s are pauses, not frames."""
    frames = sorted(set(frames))
    if len(frames) < 2 or seconds <= 0:
        return {'frames': len(frames), 'seconds': round(seconds, 1)}
    gaps = [(b - a) / 1e6 for a, b in zip(frames, frames[1:]) if 0 < b - a < 1e9]
    per_sec = {}
    for t in frames:
        per_sec[t // 1_000_000_000] = per_sec.get(t // 1_000_000_000, 0) + 1
    whole = sorted(per_sec)[1:-1]  # the first and last second are partly outside
    usual = statistics.median(gaps) if gaps else None
    p99 = pct(gaps, 99)
    return {
        'frames': len(frames), 'seconds': round(seconds, 1),
        'fps': round(len(frames) / seconds, 1),
        'fpsMedian': statistics.median([per_sec[s] for s in whole]) if whole else None,
        'low1': round(1000 / p99, 1) if p99 else None,
        'frameMs': round(usual, 2) if usual else None,
        'slowPct': round(100 * sum(g > 1.5 * usual for g in gaps) / len(gaps), 2) if gaps else None,
    }


def mean(xs):
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 2) if xs else None


def summarize(frames, samples, focus_s):
    """frames: (phase, settled, layer, present_ns); samples: dicts with phase, settled and the readings; focus_s: seconds
    the game was in front, per phase, after settling."""
    by_layer = {}
    for ph, ok, layer, t in frames:
        if ok:
            by_layer[layer] = by_layer.get(layer, 0) + 1
    main = max(by_layer, key=by_layer.get) if by_layer else None
    out = {'layer': main, 'phases': {}}
    groups = {'off1': ('off1',), 'on': ('on',), 'off2': ('off2',), 'off': ('off1', 'off2')}
    for g, phs in groups.items():
        fr = [t for ph, ok, layer, t in frames if ok and layer == main and ph in phs]
        st = frame_stats(fr, sum(focus_s.get(p, 0) for p in phs)) if len(phs) == 1 else None
        if st is None:  # pooled off: frame stats per phase, then joined
            parts = [frame_stats([t for ph, ok, layer, t in frames if ok and layer == main and ph == p], focus_s.get(p, 0)) for p in phs]
            secs = sum(x['seconds'] for x in parts)
            n = sum(x['frames'] for x in parts)
            st = {'frames': n, 'seconds': round(secs, 1), 'fps': round(n / secs, 1) if secs else None,
                  'low1': mean([x.get('low1') for x in parts]), 'slowPct': mean([x.get('slowPct') for x in parts]),
                  'fpsMedian': mean([x.get('fpsMedian') for x in parts]), 'frameMs': mean([x.get('frameMs') for x in parts])}
        sm = [s for s in samples if s['settled'] and s['phase'] in phs and s.get('game')]
        st.update({k: mean([s.get(k) for s in sm]) for k in ('gameCpu', 'cooldownCpu', 'totalCpu', 'gpuMhz', 'skinC')})
        st['skinEnd'] = sm[-1].get('skinC') if sm else None
        out['phases'][g] = st
    on, off = out['phases']['on'], out['phases']['off']
    if on.get('fps') and off.get('fps'):
        out['fpsChangePct'] = round(100 * (on['fps'] - off['fps']) / off['fps'], 1)
    if on.get('low1') and off.get('low1'):
        out['low1ChangePct'] = round(100 * (on['low1'] - off['low1']) / off['low1'], 1)
    return out


def markdown(s, meta):
    ph = s['phases']
    f = lambda x, d=1, u='': '–' if x is None else f'{x:.{d}f}{u}'
    L = ['## Game performance: frame rate', '',
         f"{meta.get('game') or 'The game'} on {meta.get('device', 'the phone')}, Guard mode {meta.get('mode', '?')}. "
         'Frames counted from Android\'s compositor; the first 10 s of each phase left out. '
         'CPU is % of one core; total CPU is the whole phone, % of all cores.', '',
         '| | Guard off (1) | Guard on | Guard off (2) | Off, both | On vs off |', '|---|---|---|---|---|---|']
    rows = [('Game on screen', 'seconds', 0, ' s'), ('Average fps', 'fps', 1, ''), ('Median fps (per second)', 'fpsMedian', 0, ''),
            ('1% low fps', 'low1', 1, ''), ('Slow frames', 'slowPct', 2, '%'), ('Game CPU', 'gameCpu', 1, '%'),
            ('Cooldown CPU', 'cooldownCpu', 1, '%'), ('Total CPU', 'totalCpu', 1, '%'), ('GPU clock', 'gpuMhz', 0, ' MHz'),
            ('Skin temperature', 'skinC', 1, ' °C')]
    for label, k, d, u in rows:
        a, b = ph['on'].get(k), ph['off'].get(k)
        diff = '' if a is None or b is None else f'{a - b:+.{d}f}{u}'
        if k in ('fps', 'low1') and b:
            diff += f' ({100 * (a - b) / b:+.1f}%)'
        L.append(f"| {label} | {f(ph['off1'].get(k), d, u)} | {f(a, d, u)} | {f(ph['off2'].get(k), d, u)} | {f(b, d, u)} | {diff} |")
    L += ['', f"Main layer: `{s.get('layer')}`."]
    if meta.get('polls'):
        L.append(f"{meta.get('overflows', 0)} of {meta['polls']} frame polls found a full buffer of new frames, where some may "
                 'have been missed.' + (' Too many: treat the fps as a lower bound.' if meta.get('overflows', 0) > 0.01 * meta['polls'] else ''))
    L.append('')
    return '\n'.join(L)


def chart(path, frames, samples, layer, t0):
    try:
        import matplotlib
        matplotlib.use('Agg')
        import matplotlib.pyplot as plt
    except ImportError:
        return False
    per_sec = {}
    for ph, ok, lay, t, wall in frames:
        if lay == layer:
            per_sec[int(wall - t0)] = per_sec.get(int(wall - t0), 0) + 1
    xs = sorted(per_sec)
    fig, ax = plt.subplots(2, 1, figsize=(10, 5.2), sharex=True, gridspec_kw={'height_ratios': [2, 1]})
    spans, cur, start = [], None, None
    for s in samples:
        if s['phase'] != cur:
            if cur is not None:
                spans.append((cur, start, s['t'] - t0))
            cur, start = s['phase'], s['t'] - t0
    if cur is not None and samples:
        spans.append((cur, start, samples[-1]['t'] - t0))
    for a in ax:
        for ph, x0, x1 in spans:
            if ph == 'on':
                a.axvspan(x0 / 60, x1 / 60, color='#2a9d8f', alpha=0.14, lw=0)
    ax[0].plot([x / 60 for x in xs], [per_sec[x] for x in xs], color='#264653', lw=0.9)
    ax[0].set_ylabel('Game frames per second')
    ax[0].set_title('Game frame rate with the Guard off and on (shaded)', loc='left', fontsize=11)
    ax[0].set_ylim(bottom=0)
    ax[1].plot([(s['t'] - t0) / 60 for s in samples], [s.get('cooldownCpu') or 0 for s in samples], color='#e76f51', lw=0.9)
    ax[1].set_ylabel('Cooldown CPU %')
    ax[1].set_xlabel('Minutes')
    for a in ax:
        a.spines[['top', 'right']].set_visible(False)
    fig.tight_layout()
    fig.savefig(path, dpi=150)
    return True


# ---------- the recorder ----------

def record(adb, out):
    os.makedirs(out, exist_ok=True)
    if 'device' not in subprocess.run(adb.base + ['get-state'], capture_output=True, text=True).stdout:
        sys.exit('No phone found over adb. Plug it in and allow USB debugging.')
    meta = {'device': adb.sh('getprop ro.product.model').strip(), 'android': adb.sh('getprop ro.build.version.release').strip()}
    since = adb.sh('date +%s.%N').strip()[:14]
    lc = adb.logcat(since)
    q = queue.Queue()
    threading.Thread(target=lambda: [q.put(line) for line in lc.stdout], daemon=True).start()
    print(f"Recording from {meta['device']}. Now tap Run the game test in Cooldown's Guard tab, then open the game and play.")
    print('Stops by itself when the test ends; Ctrl-C to stop sooner.')

    st = {'phase': None, 'phase_at': 0, 'ended': False, 'layers': [], 'pkg': None, 'game': False, 'overflows': 0, 'polls': 0}
    frames, samples, focus_s = [], [], {}

    def settled():
        return st['phase'] in PHASES and time.time() - st['phase_at'] >= SETTLE_S

    def frame_loop():
        # Android keeps a layer's last 127 frames: about a second at 120 fps. Poll well inside that.
        last_seen = {}
        while not st['ended']:
            t0 = time.time()
            layers, phase = st['layers'], st['phase']
            if layers and phase:
                cmd = '; '.join(f"echo '@@{i}'; dumpsys SurfaceFlinger --latency '{n}'" for i, n in enumerate(layers))
                try:
                    text = adb.sh(cmd, timeout=5)
                except subprocess.TimeoutExpired:
                    continue
                ok = settled() and st['game']
                st['polls'] += 1
                for chunk in text.split('@@')[1:]:
                    idx, _, body = chunk.partition('\n')
                    name = layers[int(idx)]
                    ts = parse_latency(body)
                    seen = last_seen.get(name)
                    if seen is not None and len(ts) >= 120 and min(ts) > seen:
                        st['overflows'] += 1  # every frame in the buffer is new: some before it may be lost
                    frames.extend((phase, ok, name, x, t0) for x in ts if seen is None or x > seen)
                    if ts:
                        last_seen[name] = max(seen or 0, max(ts))
            time.sleep(max(0.0, 0.35 - (time.time() - t0)))

    threading.Thread(target=frame_loop, daemon=True).start()
    cpu_prev, last_sample, last_skin, last_focus, skin, last_tick = {}, 0, 0, 0, None, time.time()
    cool_pid = adb.sh('pidof app.cooldown.coach').split()
    try:
        while not st['ended']:
            now = time.time()
            while not q.empty():
                line = q.get()
                m = re.search(r'phase=(\w+)', line)
                if m:
                    st['phase'], st['phase_at'] = m.group(1), time.time()
                    print(f'  {time.strftime("%H:%M:%S")} phase: {st["phase"]}')
                    if st['phase'] == 'done':
                        st['ended'] = True
                elif re.search(r'\bstart t=', line):
                    m = re.search(r'mode=(\w+)', line)
                    meta['mode'] = m.group(1) if m else None
                    print(f'  {time.strftime("%H:%M:%S")} test started')
                elif 'end why=' in line:
                    st['ended'] = True
                    print(f'  {time.strftime("%H:%M:%S")} test ended: {line.split("end why=")[-1].strip()}')
            if now - last_focus >= 3:
                last_focus = now
                f = focused_package(adb)
                if f != st['pkg'] or not st['layers']:
                    st['pkg'] = f
                    layers = layers_for(adb, f) if f and f != 'app.cooldown.coach' else []
                    if layers and not meta.get('game') and st['phase']:
                        meta['game'] = f
                    st['layers'] = layers if f == meta.get('game') else []
                st['game'] = bool(st['layers'])
            if st['game'] and settled():
                focus_s[st['phase']] = focus_s.get(st['phase'], 0) + (now - last_tick)
            last_tick = now
            if now - last_sample >= 2 and st['phase']:
                pids = {'game': adb.sh(f'pidof {meta["game"]}').split()[:1] if meta.get('game') else [], 'cooldown': cool_pid[:1]}
                cmd = "head -1 /proc/stat; " + '; '.join(f"echo @@{k}; cat /proc/{p[0]}/stat" for k, p in pids.items() if p) \
                      + '; echo @@gpu; cat /sys/devices/platform/1f000000.mali/cur_freq'
                text = adb.sh(cmd)
                s = {'t': now, 'phase': st['phase'], 'settled': settled(), 'game': st['game']}
                head = text.split('@@')[0].split()
                if head and head[0] == 'cpu':
                    tot = [int(x) for x in head[1:]]
                    busy, allt = sum(tot) - tot[3] - (tot[4] if len(tot) > 4 else 0), sum(tot)
                    if 'total' in cpu_prev:
                        b0, a0 = cpu_prev['total']
                        s['totalCpu'] = round(100 * (busy - b0) / max(1, allt - a0), 1)
                    cpu_prev['total'] = (busy, allt)
                for chunk in text.split('@@')[1:]:
                    key, _, body = chunk.partition('\n')
                    key = key.strip()
                    if key == 'gpu':
                        try:
                            s['gpuMhz'] = int(body.split()[0]) / 1000
                        except (IndexError, ValueError):
                            pass
                    elif key in pids:
                        c = proc_cpu(body)
                        if c is not None and key in cpu_prev and cpu_prev[key][2] == pids[key][0]:
                            c0, t0, _ = cpu_prev[key]
                            s[f'{key}Cpu'] = round(100 * (c - c0) / CLK_TCK / max(0.1, now - t0), 1)
                        if c is not None:
                            cpu_prev[key] = (c, now, pids[key][0])
                if now - last_skin >= 5:
                    last_skin = now
                    skin = skin_temp(adb.sh('dumpsys thermalservice'))
                s['skinC'] = skin
                samples.append(s)
                last_sample = now
            time.sleep(max(0.0, 0.5 - (time.time() - now)))
    except KeyboardInterrupt:
        print('Stopped.')
    finally:
        st['ended'] = True
        lc.terminate()
    time.sleep(0.5)

    with open(os.path.join(out, 'frames.csv'), 'w', newline='') as fh:
        w = csv.writer(fh)
        w.writerow(['phase', 'counted', 'layer', 'present_ns', 'seen_at'])
        w.writerows(frames)
    keys = ['t', 'phase', 'settled', 'game', 'gameCpu', 'cooldownCpu', 'totalCpu', 'gpuMhz', 'skinC']
    with open(os.path.join(out, 'samples.csv'), 'w', newline='') as fh:
        w = csv.DictWriter(fh, keys, extrasaction='ignore')
        w.writeheader()
        w.writerows(samples)
    s = summarize([fr[:4] for fr in frames], samples, focus_s)
    meta.update(polls=st['polls'], overflows=st['overflows'])
    s['meta'] = meta
    with open(os.path.join(out, 'summary.json'), 'w') as fh:
        json.dump(s, fh, indent=1)
    md = markdown(s, meta)
    with open(os.path.join(out, 'fps.md'), 'w') as fh:
        fh.write(md)
    if frames and samples and chart(os.path.join(out, 'fps.png'), frames, samples, s['layer'], samples[0]['t']):
        print(f'Chart: {os.path.join(out, "fps.png")}')
    print(md)


def selftest():
    ok = True

    def check(c, what):
        nonlocal ok
        print(('  ok   ' if c else '  FAIL ') + what)
        ok &= bool(c)

    ns = 1_000_000_000
    # 60 fps for 100 s, one frame in 100 late by 25 ms (a slow frame)
    fr, t = [], 5 * ns
    for i in range(6000):
        t += 16_666_667 + (25_000_000 if i % 100 == 50 else 0)
        fr.append(t)
    st = frame_stats(fr, 100 + 60 * 25 / 1000)
    check(abs(st['fps'] - 6000 / 101.5) < 0.1, f"average fps {st['fps']} (6000 frames in 101.5 s)")
    check(st['fpsMedian'] in (58, 59, 60), f"median per second {st['fpsMedian']}")
    check(abs(st['slowPct'] - 1.0) < 0.05, f"slow frames {st['slowPct']}%")
    check(st['low1'] is not None and st['low1'] < 60, f"1% low {st['low1']} fps")
    check(parse_latency('16666667\n1 2 3\n4 9223372036854775807 6\n7 8 9\n') == [2, 8], 'latency lines: pending frames skipped')
    check(proc_cpu('123 (com.foo bar) S 1 2 3 4 5 6 7 8 9 10 500 70 0 0') == 570, 'utime + stime from /proc/pid/stat')
    check(skin_temp('Cached temperatures:\n\tTemperature{mValue=40.0, mType=3, mName=VIRTUAL-SKIN, mStatus=0}\n'
                    'Current temperatures from HAL:\n\tTemperature{mValue=35.5, mType=3, mName=VIRTUAL-SKIN, mStatus=0}\n') == 35.5,
          'skin temperature from the HAL section')
    # Guard on costs 2 fps: 60 off, 58 on
    frames = [('off1', True, 'L', i * ns // 60) for i in range(60 * 60)]
    frames += [('on', True, 'L', 100 * ns + i * ns // 58) for i in range(58 * 120)]
    frames += [('off2', True, 'L', 300 * ns + i * ns // 60) for i in range(60 * 60)]
    frames += [('on', True, 'UI', 100 * ns + i * ns) for i in range(120)]
    sm = [{'phase': p, 'settled': True, 'game': True, 'cooldownCpu': 9 if p == 'on' else 0.3} for p in ('off1', 'on', 'on', 'off2')]
    s = summarize(frames, sm, {'off1': 60, 'on': 120, 'off2': 60})
    check(s['layer'] == 'L', 'the game layer is the one with the most frames')
    check(abs(s['phases']['off']['fps'] - 60) < 0.1 and abs(s['phases']['on']['fps'] - 58) < 0.1, 'fps per phase')
    check(abs(s['fpsChangePct'] + 3.3) < 0.1, f"on vs off {s['fpsChangePct']}%")
    check(s['phases']['on']['cooldownCpu'] == 9, 'CPU per phase')
    check('| Average fps |' in markdown(s, {}), 'table')
    print('all ok' if ok else 'FAILED')
    return ok


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', default='perf-run', help='folder for the results')
    ap.add_argument('--serial', help='adb serial, with more than one phone attached')
    ap.add_argument('--adb', default=os.path.expanduser('~/Android/Sdk/platform-tools/adb') if os.path.exists(
        os.path.expanduser('~/Android/Sdk/platform-tools/adb')) else 'adb')
    ap.add_argument('--selftest', action='store_true')
    a = ap.parse_args()
    if a.selftest:
        sys.exit(0 if selftest() else 1)
    record(Adb(a.adb, a.serial), os.path.expanduser(a.out))


if __name__ == '__main__':
    main()
