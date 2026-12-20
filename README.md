# RAPTOR

**Real-time Autonomous Patrol for Tactical Operation & Reconnaissance**

RAPTOR is an autonomous drone for patrol and reconnaissance: explore a GPS-denied space, detect what matters, and respond, with all perception and mission logic on board. This repo is the hardware record of the current generation, the real drone behind the [bisg_isaac](https://github.com/akash-bappy/bisg_isaac) digital twin. Website: https://akash-bappy.github.io/raptor/

The airframe is a 5" ducted cinewhoop quadcopter. It carries a Jetson Orin NX, a PX4 Pixracer and a ZED Mini, and it flies **GPS-denied** on stereo visual-inertial odometry. Its twin runs in Isaac Sim with PX4 SITL. The sim and the real drone run the **same ROS 2 containers**, so a mission written against the twin should fly on this airframe unchanged. [docs/mission.md](docs/mission.md) covers what the mission is, what generation 1 did at UltraHack 2026, and what is not ported yet.

This repo is the hardware record of the real drone: what is on it, how it is wired, what was measured, and how it is brought up. The software stack and the simulator live in `bisg_isaac`.

> **Status:** the twin is built and flies end to end (see `bisg_isaac`). The real drone has a CAD model, a parts list and a bring-up plan. Masses, battery and the real rate-loop tune are **not measured yet**. [docs/bring-up.md](docs/bring-up.md) tracks what is still open. If this is out of date, `bisg_isaac/docs/todo.md` has the live state.

## The drone

| | |
|---|---|
| Airframe | 5" ducted cinewhoop, quad-X, about 0.3 m across. Onshape assembly "RAPTOR Whoop" (see [docs/hardware.md](docs/hardware.md)) |
| Flight controller | Pixracer (`px4_fmu-v4`), PX4 **v1.17.0**, same tag as the sim's SITL |
| Companion computer | Jetson Orin NX, JetPack 7.2 (Ubuntu 24.04, CUDA 13) |
| Vision | ZED Mini, 63 mm baseline, built-in IMU. ZED SDK 5.4.1 gives positional tracking (VIO) and depth |
| Height and motion | Lightware LW20/C down-facing rangefinder, Holybro PMW3901 optical flow, barometer and magnetometer on the FC |
| Positioning | **No GPS.** EKF2 fuses baro, LW20, flow and ZED velocity. Heading comes from the magnetometer or the ZED (see [docs/twin.md](docs/twin.md)) |
| Software | ROS 2 Jazzy, MAVROS 2.15.1, Docker (arm64 on the Jetson) |
| Mass | about 0.8 kg all-up (**placeholder estimate, not weighed**) |
| Not decided or not recorded | Motors, props, ESCs, battery and RC link |

## Digital twin and real drone

```
        bisg_isaac (simulation)                                  raptor (this repo, hardware)
 ┌─────────────────────────────────┐                      ┌─────────────────────────────────┐
 │ Isaac Sim + Pegasus             │                      │ Raptor 5" whoop                 │
 │  raptor USD (from the CAD)      │                      │  Pixracer (PX4 v1.17.0)         │
 │  ZED Mini twin, LW20, PMW3901   │                      │  ZED Mini, LW20/C, PMW3901      │
 │  PX4 SITL ◄── raptor.params ────┼──── one param file ──┼─► Pixracer                      │
 └────────────────┬────────────────┘                      └────────────────┬────────────────┘
                  │            same ROS 2 containers and topics            │
                  ▼        (MAVROS · zed-bridge · bisg_vehicle)            ▼
          /drone_1/mavros/*   /drone_1/zed/zed_node/*   /drone_1/vehicle/*
                  └───────── mission code, MRGCS, Kinetix ─────────────────┘
```

The contract both sides obey is `bisg_isaac/docs/interface-contract.md`. [docs/twin.md](docs/twin.md) lists what is shared, what differs, and the known sim-to-real gaps.

## Docs

| Doc | What it answers |
|---|---|
| [docs/mission.md](docs/mission.md) | What RAPTOR is for, the UltraHack 2026 generation, and how this build follows on |
| [docs/hardware.md](docs/hardware.md) | Parts list, wiring, sensor mounts, and the measurements still to take |
| [docs/twin.md](docs/twin.md) | How the real drone maps onto the sim: shared parts, differences, known gaps |
| [docs/bring-up.md](docs/bring-up.md) | Bench checklist (props off), first-flight gates, safety notes, open items |

The [website](https://akash-bappy.github.io/raptor/airframe.html#model) has an interactive 3D model of the airframe CAD with an exploded view. `tools/export_site_model.py` rebuilds `site/model/raptor.glb` from the CAD in `bisg_isaac`.

### Editing the website

The site has a showcase home page and one page per topic (Mission, Airframe, Navigation, Twin, Projects, Status). The `.html` pages in `site/` are generated, so don't edit them. They are built from `site/src/`:

| File | What it holds |
|---|---|
| `site/src/site.json` | Settings (`vars`: name, tagline, URL, author, year) and the `pages`. Each page has its file, title, description and list of sections. A `nav` label puts a page in the header menu, in the order listed. `"hide": true` leaves a page or a section out without deleting it |
| `site/src/sections/*.html` | One file per section. The `home-*` ones and `hero` make up the home page. To add a section, add a file and list it in a page's `sections`; to add a page, add an entry to `pages` |
| `site/src/partials/*.html` | Blocks a section includes by name. `partials/viewer.html` is the 3D viewer, included with `{{viewer}}` on the home page and the Airframe page. The home hero is split into `hero_text` (title and intro), `hero_specs` (the four facts under them), `hero_steps` (the scroll tour: one caption per part, with its side and viewing angle) and `hero_backdrop`; `logo` is the header logo |
| `site/src/css/*.css` | The styles, one file per area, joined in file name order into `site/style.css` (generated, so don't edit it). The tour's length (`--tour-step`) and the floor grid's height (`--floor`) are in `06-hero.css`; its layout is in `08-tour.css` |
| `site/src/layout.html` | The page shell: head and header |
| `site/src/footer.html` | The footer. Author and year come from `vars` |
| `site/media/` | Pictures and the generation 1 flight clip. Keep videos short and small (the clip is 14 s, 2 MB); `.gitignore` lets MP4s in only here |
| `site/grid.js`, `hero-intro.js`, `hero-tour.js`, `effects.js` | The home page scripts: the flowing floor grid, the name animation, the 3D scroll tour, and the count-ups and reveals |
| `site/site.js` | The light/dark switch, videos that play only while on screen, and forwarding of old one-page links (`/#model`) to the new pages |

`{{name}}` and the other `vars` can be used in any section. After an edit, run `python3 tools/build_site.py` (standard library only). It writes every page and `style.css`, and removes pages no longer listed. Preview with `python3 -m http.server -d site`. The Pages workflow runs the same build before deploying, so the live site always matches `site/src/`. After changing the 3D model, the favicon, or the name or tagline, run `python3 tools/render_images.py` (needs Chrome and Pillow) to redraw the hero render, the link preview image (`site/media/og.jpg`), the home-screen icon and the Twin card picture.

## Related repos

| Repo | Role |
|---|---|
| [bisg_isaac](https://github.com/akash-bappy/bisg_isaac) | The digital twin and the shared software: Isaac Sim, PX4, MAVROS, ZED stack, `./bisg` CLI |
| [MRGCS](https://github.com/akash-bappy/MRGCS) | Ground control station: live ZED video, telemetry, 3D map, autonomous waypoint missions, barcode inventory scans, and a Sensors tab that picks the EKF2 sources. Sim and real |
| [ultrahack2026](https://github.com/akash-bappy/ultrahack2026) | Generation 1: the autonomous search-and-detect mission flown at UltraHack 2026 (ArduPilot, Jetson Orin Nano) |
| [kinetix](https://github.com/akash-bappy/kinetix) | Active 3D capture: the drone plans its own camera views for indoor reconstruction. A 2-minute Warehouse tour in the twin registers every keyframe at 8 cm camera error |
| [rusko](https://github.com/akash-bappy/rusko) | Photorealistic 3D world of Rusko, Oulu, built from drone photos (summer and winter), for simulation |

## Generations

RAPTOR has had two builds. Generation 1 flew the UltraHack 2026 challenge: an ArduPilot Pixracer Pro, a Jetson Orin Nano, a 360° LiDAR and a SIYI gimbal camera, with YOLO detection. This repo used to hold its vision-stack code (DeepStream, MediaMTX, a Flask GUI). That code was removed when the repo was rebuilt around generation 2, the PX4 / ZED Mini / Isaac Sim platform described here. Generation 1's mission code and results live in [ultrahack2026](https://github.com/akash-bappy/ultrahack2026).
