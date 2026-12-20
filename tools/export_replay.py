#!/usr/bin/env python3
"""Write site/src/sections/nav-replay.html: the Navigation page's replay of one recorded simulation flight.

The flight is a Kinetix room tour. Its rosbag is in the "Run data" release of akash-bappy/kinetix:

    gh release download data -R akash-bappy/kinetix -p '20261028-163032_*.zip.*'
    cat 20261028-163032_*.zip.0* > run.zip && unzip run.zip '*.mcap'
    pip install mcap zstandard lz4          # only needed here, not by the site build
    python3 tools/export_replay.py <file.mcap>... && python3 tools/build_site.py

Two recorded topics are compared, both of the drone's body: mavros local_position/pose (PX4 EKF2's estimate) and
state/pose (the simulator's true position). The two frames are lined up once, on the ground before take-off, the way
Kinetix does it (acquisition/rig/mavros.py, world_to_map). Times are simulation time, from /clock.
"""
import bisect
import math
import pathlib
import statistics
import struct
import sys

from mcap.reader import make_reader

OUT = pathlib.Path(__file__).resolve().parent.parent / "site" / "src" / "sections" / "nav-replay.html"
EST, TRUE, CLOCK = "/drone_1/mavros/local_position/pose", "/drone_1/state/pose", "/clock"
RATE = 3          # positions a second kept for the page
AIRBORNE = 0.15   # metres above the take-off height


def position(data):
    """x, y, z of a CDR-encoded geometry_msgs/PoseStamped."""
    length = struct.unpack_from("<I", data, 12)[0]                  # frame_id, after the 4-byte header and the stamp
    at = 4 + (12 + length + 7) // 8 * 8                             # doubles sit on 8 bytes, counted after the header
    return struct.unpack_from("<3d", data, at)


def read(paths):
    est, true, clock = [], [], []
    for path in paths:
        with open(path, "rb") as fh:
            for _, channel, message in make_reader(fh).iter_messages(topics=[EST, TRUE, CLOCK]):
                if channel.topic == CLOCK:
                    sec, nsec = struct.unpack_from("<iI", message.data, 4)
                    clock.append((message.log_time, sec + nsec * 1e-9))
                else:
                    (est if channel.topic == EST else true).append((message.log_time, position(message.data)))
    return sorted(est), sorted(true), sorted(clock)


def lerp(times, values, t):
    i = min(max(bisect.bisect_left(times, t), 1), len(times) - 1)
    a, b = times[i - 1], times[i]
    k = 0 if b == a else min(max((t - a) / (b - a), 0), 1)
    return [p + (q - p) * k for p, q in zip(values[i - 1], values[i])]


def flight(est, true, clock):
    """(seconds since take-off, estimate, truth) at RATE, from take-off to the end of the flight or of the recording."""
    wall, sim = [c[0] for c in clock], [[c[1]] for c in clock]
    at = lambda rows: ([lerp(wall, sim, t)[0] for t, _ in rows], [p for _, p in rows])
    (et, ep), (tt, tp) = at(est), at(true)
    start, end = max(et[0], tt[0]), min(et[-1], tt[-1])
    ground = lerp(tt, tp, start)[2]
    up = [t for t, p in zip(tt, tp) if start <= t <= end and p[2] - ground > AIRBORNE]
    takeoff, landing = up[0], up[-1]
    rest = [t for t in et if start <= t < takeoff]
    offset = [statistics.median(lerp(et, ep, t)[i] - lerp(tt, tp, t)[i] for t in rest) for i in range(3)]
    rows = []
    for n in range(int((landing - takeoff) * RATE) + 1):
        t = takeoff + n / RATE
        rows.append((n / RATE, lerp(et, ep, t), [v + o for v, o in zip(lerp(tt, tp, t), offset)]))
    return rows


def section(rows):
    err = [math.dist(e[:2], g[:2]) for _, e, g in rows]
    flown = [0.0]
    for a, b in zip(rows, rows[1:]):
        flown.append(flown[-1] + math.dist(a[2][:2], b[2][:2]))
    worst, rms, length, seconds = max(err), math.sqrt(sum(x * x for x in err) / len(err)), flown[-1], rows[-1][0]
    minutes = f"{int(seconds // 60)}&nbsp;min {int(seconds % 60)}&nbsp;s"

    # Top view turned a quarter so the long side runs across: north to the right, east down.
    every = [p for _, e, g in rows for p in (e, g)]
    west, east = min(p[1] for p in every) - 1.5, max(p[1] for p in every) + 1.5
    top, bottom = min(p[0] for p in every) - 1.5, max(p[0] for p in every) + 1.5
    scale = 1000 / (east - west)
    height = round((bottom - top) * scale)
    xy = lambda p: f"{(p[1] - west) * scale:.1f},{(p[0] - top) * scale:.1f}"
    truth, estimate = " ".join(xy(g) for _, _, g in rows), " ".join(xy(e) for _, e, _ in rows)
    grid = "".join(f"M{x * scale:.1f} 0V{height}" for x in range(5, int(east - west) + 1, 5))
    grid += "".join(f"M0 {y * scale:.1f}H1000" for y in range(5, int(bottom - top) + 1, 5))
    start = xy(rows[0][2]).split(",")

    ceiling = math.ceil(worst * 10 + 0.5) / 10
    curve = " ".join(f"{i * 1000 / (len(err) - 1):.1f},{100 - e / ceiling * 100:.1f}" for i, e in enumerate(err))
    half = round(100 - 0.5 / ceiling * 100, 1)

    return f"""<section id="replay">
  <!-- Written by tools/export_replay.py from a recorded flight. Run it again instead of editing the numbers here. -->
  <div class="wrap">
    <p class="kicker rv">Replay</p>
    <h2 class="rv">A room tour, replayed</h2>
    <p class="sub rv">A second simulated flight, separate from the 359&nbsp;m one. The drone tours a warehouse room to photograph it for a 3D model, covering {length:.0f}&nbsp;m in {minutes}.</p>
    <div class="tour" id="tour" data-rate="{RATE}" data-err="{','.join(str(round(e * 100)) for e in err)}" data-dist="{','.join(str(round(d)) for d in flown)}">
      <dl class="tour-now">
        <div><dt>Time</dt><dd class="now-time">{int(seconds // 60)}:{int(seconds % 60):02d}</dd></div>
        <div><dt>Flown</dt><dd class="now-dist">{length:.0f}&nbsp;m</dd></div>
        <div><dt>Estimate off by</dt><dd class="now-err">{err[-1]:.2f}&nbsp;m</dd></div>
      </dl>
      <ul class="key"><li><i class="true"></i>True path</li><li><i class="est"></i>Drone's own estimate</li></ul>
      <svg class="tour-map" viewBox="0 0 1000 {height}" role="img" aria-label="Top view of the flight. The drone's own estimate follows the true path round the room, never more than {worst:.2f} metres from it.">
        <path class="grid" d="{grid}"/>
        <polyline class="ghost" points="{truth}"/>
        <polyline class="t" points="{truth}"/>
        <polyline class="e" points="{estimate}"/>
        <circle class="home" cx="{start[0]}" cy="{start[1]}" r="9"/>
        <circle class="dot-t" r="9" transform="translate({xy(rows[-1][2])})"/>
        <circle class="dot-e" r="6" transform="translate({xy(rows[-1][1])})"/>
        <path class="rule" d="M20 {height - 18}h{5 * scale:.1f}"/><text x="20" y="{height - 30}">5 m</text>
      </svg>
      <div class="tour-ctl" hidden>
        <button type="button" class="btn">Play</button>
        <input type="range" min="0" max="{len(rows) - 1}" value="{len(rows) - 1}" aria-label="Time in the flight">
      </div>
      <figure class="tour-err">
        <figcaption><b>How far off the estimate was</b><span>largest {worst:.2f}&nbsp;m, typical (RMS) {rms:.2f}&nbsp;m</span></figcaption>
        <div class="tour-plot">
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
            <path class="grid" d="M0 {half}H1000M0 100H1000"/>
            <polyline points="{curve}"/>
            <path class="cursor" d="M1000 0V100"/>
          </svg>
          <span style="top:{half}%">0.5&nbsp;m</span>
        </div>
      </figure>
    </div>
    <p class="note rv">Flown on 2026-10-28. Both paths are recorded: the true one by the simulator, the other by the drone. The camera on its own was not logged on this flight. <a href="https://github.com/akash-bappy/kinetix/releases/tag/data">Flight data</a></p>
  </div>
  <script src="replay.js" defer></script>
</section>
""", (len(rows), length, seconds, worst, rms, err[-1])


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    est, true, clock = read(sys.argv[1:])
    html, (n, length, seconds, worst, rms, final) = section(flight(est, true, clock))
    OUT.write_text(html)
    print(f"{OUT.name}: {len(est)} estimate and {len(true)} true positions -> {n} points, {length:.1f} m, {seconds:.0f} s, "
          f"error max {worst:.3f} m, rms {rms:.3f} m, final {final:.3f} m, {len(html) // 1024} KB")
