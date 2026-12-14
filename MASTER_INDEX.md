# IndiaRailCOO: master index and summary

Updated 2026-12-08. The timetable is now the current one: trains running on 8 Dec 2026, from the NTES snapshot of 30 Aug 2026. The 2016 (datameet) build is kept in `_previous_version_2026-12-08_datameet2016/`. The earlier "IndiaRailSim Atlas" files are in `_previous_version_2026-11-10/`.

## Summary

Browser-only simulator of the Indian Railways network: 8,986 stations, about 9,500 block sections (67,600 route-km), 9,999 timetabled trains with their real days of running, both Dedicated Freight Corridors (schematic), 25 modelled freight flows, capacity editing, incidents, scenarios and a special-train planner.

The trains include 162 Vande Bharat, 86 Amrit Bharat, 52 Rajdhani, 44 Shatabdi, 1,883 express, 1,311 superfast, about 3,200 passenger/MEMU/DEMU and about 2,940 suburban trains (Kolkata 1,494, Chennai 787, Mumbai 441, Hyderabad MMTS 88, Delhi 80, others 48). NTES lists only part of Mumbai's local service.

## How to run

| Way | Command |
|---|---|
| Directly | Open `index.html` in a browser (keep `india_rail_coo_data.js` beside it) |
| Local server | `python3 server.py --port 8097`, then http://localhost:8097 |
| Public copy | Cloudflare Worker `india-rail-sim` serves `cf/public/`: https://india-rail-sim.aih2o.workers.dev (see `RUNNING.md`) |
| claude.ai artifact | "IndiaRailCOO" (owner-only), the same two files; republish both when the build changes (see `RUNNING.md`) |

## Files

| File | What it is |
|---|---|
| `index.html` | The whole application: page, styles, simulation engine, interface |
| `india_rail_coo_data.js` | Data pack (4.2 MB): stations, sections, packed timetable with days of running, DFCs, freight flows, boundaries |
| `server.py` | Small static file server |
| `railctl.sh` | Start/stop/status launcher (the local server is retired; the Worker serves the public copy) |
| `MASTER_INDEX.md` | This file |
| `src_build/head.html` | Page markup and styles |
| `src_build/core.js` | Data decode, routing, simulation engine, planner (no DOM) |
| `src_build/ui.js` | Map rendering, panels, controls |
| `src_build/assemble_page.py` | Rebuilds `index.html` from the three parts above |
| `src_build/prepare_current.py` | Turns the current NTES timetable (community GTFS feed + raw NTES train profiles) into a timetable folder for `build_data.py` |
| `src_build/build_data.py` | Builds the data pack from a timetable folder (current, or a datameet/railways clone) and datameet/maps |
| `data_sources/` | The GTFS feed used (`indianrailways-gtfs_2026-08-30.zip`) and the converter's report |
| `cf/` | Cloudflare Worker config; `cf/public/` is the deployed copy of `index.html` + data pack |
| `_previous_version_2026-12-08_datameet2016/` | The 2016 build: `index.html`, data pack, `core.js`, `ui.js`, `head.html`, original `build_data.py` |
| `_previous_version_2026-11-10/` | Old Atlas files exactly as found |

## Rebuilding the timetable

Sources, both from github.com/Neo2308/indianrailways-gtfs (commit `b340b70`, 30 Aug 2026; no licence file in that repository):
- `gtfs/gtfs.zip`: GTFS built from NTES, refreshed about quarterly (May and Aug 2026 so far): halts, public times, days of running, validity dates. A copy is in `data_sources/`.
- `cache-data/`: raw NTES train profiles fetched Nov 2025 (513 MB unpacked): official train type, gauge, owning zone, station zones, and the working timetable listing every passing station. Get it with
  `curl -L -o repo.tar.gz https://codeload.github.com/Neo2308/indianrailways-gtfs/tar.gz/refs/heads/main && tar -xzf repo.tar.gz --wildcards '*/cache-data/*'`.

Steps (use `~/projects/TeraIndia/main/.venv/bin/python`, which has pyshp, shapely and numpy):
1. `python -I src_build/prepare_current.py <unzipped gtfs> <cache-data> <datameet/railways clone> <datameet/maps> <out_dir> 2026-12-08`
   (the last argument is the date the trains must be running on; datameet/maps is at `~/hydrodata/raw/datameet_maps`).
2. `python -I src_build/build_data.py <out_dir> <datameet/maps> india_rail_coo_data.js`
3. `python3 src_build/assemble_page.py`, then copy `index.html` and `india_rail_coo_data.js` into `cf/public/` and deploy (command in `RUNNING.md`). Republish the claude.ai artifact and update the FrontDoor blurb if the counts change.

Rules in `prepare_current.py`:
- Every regular train in the feed, plus specials (numbers starting 0) still valid on the date.
- Where a regular train's GTFS schedule had expired by the date (281 trains, mostly Konkan Railway monsoon timings that end in October), NTES Nov 2025 halts are used instead. 42 others keep their expired August times.
- Passing stations come from the NTES working timetable, fitted inside the current halt-to-halt times (3,165 trains). Trains without one (most passenger, MEMU, DEMU and suburban trains) stop nearly everywhere anyway.
- The feed's `calendar.txt` misses 154 service ids, so days and dates are read from the service id itself (`Tue-Fri-Sun_20260722-20270830`).

Changes in `build_data.py` for this data: real days of running (`days` mask, Monday = bit 0), new train types, and real rail km per hop. Express hops between distant halts are treated as shortcuts when a path through other stations is about as long as the train's real km. Suburban trains do not count toward a station's importance (`S.h`, used for labels and the planner), and count a third for platform lines (Howrah 24, Sealdah 21). Station codes renamed since 2016 are updated (MGS→DDU, ALD→PRYJ, CSTM→CSMT, JHS→VGLJ, BCT→MMCT, KLMC→KLMG, JUD→YJUD, ARW→NPBR).

## What is real, inferred or modelled

| Layer | Status |
|---|---|
| Timetable, days of running, train types | Real: NTES as of 30 Aug 2026, trains running on 8 Dec 2026 |
| Passing times between halts | Interpolated from NTES working timetables (Nov 2025) |
| Stations | Real: NTES coordinates via the GTFS feed; 101 from datameet (2016); 17 badly placed ones dropped |
| India outline and states | Survey of India depiction, datameet/maps |
| Track alignment | Derived: straight links between consecutive timing points |
| Single/double/multi line, signalling, speed limits, station lines | Inferred from the timetable |
| WDFC and EDFC alignment and stations | Schematic |
| Freight trains, people on board | Modelled |
| Electrification | Assumed |
| Mumbai suburban | Partial: NTES lists about 440 of Mumbai's locals |

## Known gaps

- The timetable is the 30 Aug 2026 snapshot. Trains started or retimed after that (for example winter specials) are missing until the feed is refreshed.
- The source repository has no licence file. Credit it, and settle the licence before publishing the data on GitHub.
