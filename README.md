# <img src="assets/logo/SuperCargo-Logo.png" alt="SuperCargo logo" height="48" align="bottom"> SuperCargo

[![Discord](https://img.shields.io/badge/Discord-Join%20the%20community-5865F2?logo=discord&logoColor=white)](https://discord.gg/GyjvYRTJfk)

A desktop app for Star Citizen haulers who stack a pile of contracts into one run.
It pulls everything into a single manifest: box-size math, a route that orders your
stops, a 3D loading guide, and per-run earnings, in a holographic mobiGlas-style
interface.

**New here? Read the [FAQ](FAQ.md). Questions, bugs, or feature ideas? Join the community on [Discord](https://discord.gg/GyjvYRTJfk).**

## Download

Grab the latest build (**v0.9.2**) from the [Releases page](https://github.com/AquatikJustice/SuperCargo/releases).

- **Windows installer** (`SuperCargo-Setup-*.exe`) installs and auto-updates.
- **Windows portable** (`SuperCargo-Portable-*.exe`) is a single exe with no install.
- **Windows zip** (`SuperCargo-*-win.zip`) is the unpacked folder, drop it wherever.
- **Linux** (`SuperCargo-*.AppImage`) make it executable and run it (see Linux notes below).

The builds are not code-signed, so Windows SmartScreen may warn you on first run. Click
"More info", then "Run anyway".

### Linux notes

The Linux AppImage is **new and untested**, so treat it as experimental for now.

1. Make it executable: `chmod +x SuperCargo-*.AppImage` (or right-click, Properties, Allow executing).
2. Run it by double-clicking, or from a terminal: `./SuperCargo-*.AppImage`.
3. If it will not start, install FUSE: `sudo apt install libfuse2` on Debian/Ubuntu, or your
   distro's equivalent.

If you hit problems, please open an issue with your distro and what happened.

## Features

- **Automatic contract tracking.** Picks up hauling accepts, objectives, completions, and abandons
  from the game log as they happen.
- **Manifest.** Every active contract's cargo in one place, grouped by destination or by contract,
  with per-stop SCU and box totals and a live hold-capacity bar.
- **Guided loading.** One walk plans the whole load: what to grab at each stop, where it goes in the
  3D hold, and what to drop along the way. Drag any box anywhere at any step, and undo any move.
- **3D cargo grid.** A packed view of your hold, color-coded by destination, loaded in delivery
  order so you never dig one stop out from under another.
- **Current ship list.** New ships and their cargo grids, modular ones included, arrive with the
  regular data updates while the app is open, no new version needed.
- **Personal storage.** Park Stor-All crates in your hold; the planner packs and routes around them.
- **Off-grid cargo.** Carry loose boxes on a pad beside your bays and drag them on and off any time.
- **Route optimization.** Orders your stops to cut travel, and shows the run's total distance. Drag
  to override whenever you want.
- **OCR capture.** Reads the mobiGlas contract screen to fill in objectives, pickups, max box size,
  and reward for you to confirm. Can also scan the game log to catch contracts you accepted while
  the app was closed.
- **Multi-pickup contracts.** Every pickup on a split haul shows up as its own stop. The game only
  gives a total for these, so you enter what's actually waiting when you arrive, and the plan
  adjusts from there.
- **Community box sizes.** When you fix a contract's box sizes, players who take the same kind of
  contract get them filled in, and you get theirs. Your own fixes come back the next time you take
  that contract.
- **Shared contracts.** Shares show up from the log with your split of the reward, and the full
  payout comes back automatically when the sharer leaves the contract.
- **Crew Mode (beta).** Start a crew and paste the code into chat. Everyone who joins sees your
  route, manifest, and cargo grid as you work, and can look around on their own. You see who's
  connected.
- **Edit anything.** Change a contract after you add it. Pickup, reward, rank, max box size, and
  each objective's commodity, amount, and destination are all editable inline.
- **Turn-in tracking.** On submit, record a full, partial, or no turn-in per stop, including partial
  payouts and the reputation line.
- **Runs and history.** Work is grouped into runs. One trip is one run. History keeps each run's
  contracts and earnings.
- **Compact overlay.** A small always-on-top "next stop" card you can pin over the game, with
  adjustable size, opacity, and corner.
- **Game feed.** Turn on Game Telemetry in Star Citizen's options and paste its passphrase into
  Settings. SuperCargo then switches to the ship you're flying (unless you turn that off), plans
  your route from where you are, shows your shard, and counts down your quantum jump on the stop
  you're heading to.
- **Vanilla or StarStrings.** Reads contracts the same with the game's own text or StarStrings. With
  StarStrings, blueprint chances and reputation show up too.

## Screenshots

Click any shot to view it full size.

<table>
  <tr>
    <td width="50%">
      <a href="assets/screens/manifest.png"><img src="assets/screens/manifest.png" alt="Cargo manifest grouped by destination" width="100%"></a>
      <br><sub><b>Manifest:</b> every contract's cargo, grouped by destination</sub>
    </td>
    <td width="50%">
      <a href="assets/screens/contracts.png"><img src="assets/screens/contracts.png" alt="Contracts page with inline editing" width="100%"></a>
      <br><sub><b>Contracts:</b> inline-edit anything the log did not capture</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <a href="assets/screens/cargo-grid.png"><img src="assets/screens/cargo-grid.png" alt="3D cargo grid color-coded by destination" width="100%"></a>
      <br><sub><b>3D cargo grid:</b> color-coded by destination</sub>
    </td>
    <td width="50%">
      <a href="assets/screens/ocr-capture.png"><img src="assets/screens/ocr-capture.png" alt="OCR capture of a contract screen" width="100%"></a>
      <br><sub><b>OCR capture:</b> reads the mobiGlas contract screen</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <a href="assets/screens/manual-entry.png"><img src="assets/screens/manual-entry.png" alt="Manual contract entry" width="100%"></a>
      <br><sub><b>Manual entry:</b> add a contract by hand</sub>
    </td>
    <td width="50%">
      <a href="assets/screens/history.png"><img src="assets/screens/history.png" alt="Run history with contracts and earnings" width="100%"></a>
      <br><sub><b>History:</b> past runs with their contracts and earnings</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <a href="assets/screens/overlay.png"><img src="assets/screens/overlay.png" alt="Compact next-stop overlay" width="100%"></a>
      <br><sub><b>Compact overlay:</b> pin the next stop over the game</sub>
    </td>
    <td width="50%"></td>
  </tr>
</table>

## Requirements

- Windows or Linux
- Star Citizen installed

## Privacy

SuperCargo runs on your PC. It sends a small **anonymous** usage snapshot on launch so we can
see roughly how many people use it and which features are worth developing. That snapshot is a
random device ID, app version, which OCR engine you use and how accurately it reads your
contracts, your screen and game resolution, the ships you haul with, and a few toggle settings. It never includes your contracts,
screenshots, or any personal information, and you can turn it off under **Settings -> Usage
Stats**. Box sizes you correct are shared so other players get them filled in, and Crew Mode
sends the leader's run to the crew while a crew is open. OCR training uploads are opt-in.

SuperCargo only reads the game feed and never sends commands to the game. Your location, shard,
and quantum travel stay on your PC and are never shared with your crew.

Questions about your data? Ask on [Discord](https://discord.gg/GyjvYRTJfk).

## Credits

Community data sources: [UEXcorp](https://uexcorp.space) (ships, commodities, locations,
distances), [sc-cargo.space](https://sc-cargo.space) and [Ratjack](https://ratjack.net/Star-Citizen/Cargo-Grids/)
(cargo-grid layouts), and [scunpacked](https://github.com/StarCitizenWiki/scunpacked-data)
(datamined reference). Thank you.

> ### Star Citizen - Made by the Community
>
> SuperCargo is an **unofficial** Star Citizen community tool. It is **not** endorsed by,
> sponsored by, or affiliated with Cloud Imperium Games or Roberts Space Industries.
>
> Star Citizen®, Squadron 42®, Roberts Space Industries®, and Cloud Imperium® are registered
> trademarks of Cloud Imperium Rights LLC. All game content and related marks are the property
> of Cloud Imperium Rights LLC and Cloud Imperium Rights Ltd. See the
> [Star Citizen Fankit](https://robertsspaceindustries.com/en/fankit) and the Fankit & Fandom
> FAQ for community-use guidelines.
>
> The **"Made by the Community"** badge is an official Fankit asset, included under those
> guidelines in [`assets/MBTC-logos/`](assets/MBTC-logos/) (the app loads it from
> `src/renderer/public/made-by-community.png`). The Settings -> ABOUT panel always shows the
> text attribution above.
