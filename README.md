# vacs for Stream Deck

[![CI](https://github.com/FerrLab/vacs-streamdeck-plugin/actions/workflows/ci.yml/badge.svg)](https://github.com/FerrLab/vacs-streamdeck-plugin/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

A Stream Deck plugin for [vacs](https://vacs.network), the open-source VATSIM ATC Communication
System. It puts push-to-talk, direct-access station keys, answer / end, prio and the volumes on
your Stream Deck, with a ready-made profile for every Stream Deck model.

The plugin talks to the remote control server built into vacs (`ws://127.0.0.1:9600/ws`), so a key
on the deck behaves exactly like the matching key in the vacs window and both stay in step.

<img src="docs/layouts/plus.svg" alt="The vacs profile on a Stream Deck +" width="440">

> This is a community project. It is not part of [vacs](https://github.com/vacs-project/vacs) and
> is not affiliated with or endorsed by the vacs project, VATSIM or Elgato.

## Requirements

- Windows 10 or later
- Stream Deck app 7.1 or later, with any Stream Deck model
- vacs 3.x with remote control enabled

## Install

1. Download `com.ferrlab.vacs.streamDeckPlugin` from the
   [latest release](https://github.com/FerrLab/vacs-streamdeck-plugin/releases/latest) and
   double-click it.
2. In vacs, enable **Settings > Remote control**.
3. Stream Deck offers to install the **vacs** profile that fits your device. Accept it.

The plugin expects vacs at `127.0.0.1:9600`. If yours listens elsewhere, change **vacs address**
in the settings of any vacs key.

## Setting up the keys

**Push-to-talk.** The PTT key in the bundled profiles holds **Left Ctrl** while you press it, the
usual radio push-to-talk. If you transmit with another key, select the PTT key in the Stream Deck
app and pick it there. F13 is a good choice because no keyboard has it: set the key to F13, then
in vacs open **Settings > Hotkeys**, click the binding and press the Stream Deck key. A second PTT
key on F14 can serve the other function if you use both call and radio push-to-talk.

The key shows a `!` badge when its key is not bound to anything in vacs, `RAD` when it is your
radio PTT and `PTM` when it is push-to-mute.

**Stations.** A Station key shows **SET STATION** until you give it one: select the key and choose
the station from the list, which is filled from your vacs profile. On the Stream Deck + and + XL
the station wheel already lists every online station, so Station keys are optional there.

**Getting in and out.** Drag **Open vacs Profile** onto a key of your normal profile. It opens the
vacs profile and blinks when a call comes in. **Back** in the vacs profile returns you to where
you were.

## Profiles

Every profile follows the same idea: the tools you use most in the top row, the less used ones
below, Station keys in the space that is left.

| Model | Keys | Dials | Layout |
| --- | --- | --- | --- |
| Stream Deck + | 4 × 2 | 4 | Tools on the keys, station wheel and three volumes on the dials |
| Stream Deck + XL | 9 × 4 | 6 | Tools in row 1, Station keys below, station wheel, call status and four volumes on the dials |
| Stream Deck XL | 8 × 4 | | Tools in row 1, Station keys below |
| Stream Deck (15 keys) | 5 × 3 | | Tools in row 1, Station keys, less used tools in row 3 |
| Stream Deck Neo | 4 × 2 | | Tools in row 1, three Station keys and Back in row 2 |
| Stream Deck Mini | 3 × 2 | | PTT, Answer / End, Say Again, two Station keys, Back |
| Stream Deck Pedal | 3 pedals | | Answer / End, PTT, Say Again |

[docs/profiles.md](docs/profiles.md) shows each layout key by key.

The Stream Deck + profile has been used on the real device. The others are built to the same file
format and covered by the tests, but have not been tried on the hardware yet. If you own one of
those models, a report of how it went is very welcome.

Good to know:

- Stream Deck installs a bundled profile once and never updates it. When a plugin update changes a
  layout you get a second **vacs** profile: delete the old one in **Preferences > Profiles**.
- Let the plugin install the profile. **Open vacs Profile** can only switch to a profile the
  plugin installed itself, not to a copy you imported by hand.
- The Stream Deck Studio does not take Stream Deck app profiles. Stream Deck Mobile and Virtual
  Stream Deck have no bundled profile, but all actions work there: drag them from the **vacs**
  category.

## Actions

| Action | Where | What it does |
| --- | --- | --- |
| Station | key | Same as a vacs direct-access key: call, answer when it rings, end, dismiss busy. On one of your own stations it cycles the call source (next call only, default, off). Colours match vacs. |
| Push-to-talk | key | Holds a key (F13 by default) while pressed, so vacs PTT works with any window focused. Optional latch mode. |
| Answer / End | key | Answers the next incoming call (prio first), otherwise ends or cancels the active call. Shows the caller and a call timer. |
| Prio | key | Call prio for the next call, or radio prio. |
| Say Again | key | Replays the last transmission (press again to stop). |
| Call Source | key | Shows the station you call from; press to cycle through your own stations. |
| Radio Link | key | TrackAudio / Audio for VATSIM link state (RX, TX, disconnected); press to reconnect. |
| vacs Connection | key | vacs network status; press to connect, hold about 1 s to disconnect. |
| Back | key | Returns to the profile you used before the vacs profile. |
| Open vacs Profile | key | For your normal profile: opens the vacs profile for this device, blinks when a call comes in. |
| Station Browser | dial | Turn to scroll through stations, push or tap to call / answer / end. Jumps to a station when it calls you. Filter with patterns such as `SBGR_* SBSP_*`. |
| Call Status | dial | Ringing / calling / in call with a timer. Push answers or ends. When idle: turn to choose the default call source, push to arm prio. |
| Volume | dial | Output, mic, click or chime volume. Push to mute. |

## Troubleshooting

- **PTT does nothing.** Run vacs and Stream Deck at the same privilege level (both normal or both
  as administrator), otherwise Windows blocks the injected key. Also check for the `!` badge
  described above.
- **Keys say "vacs offline".** vacs is not running, remote control is off, or the address is
  different from the one set in the key settings.
- **Keys say the plugin is missing after an update.** Quit Stream Deck from its tray icon and
  start it again. "Check now" will not help: the plugin is not on the Elgato Marketplace.
- **Back does nothing.** Stream Deck has no earlier profile to return to, for example right after
  it starts. Open your normal profile the usual way.

The vacs remote control server has no authentication. If you do not use a tablet or another PC as
a remote, set the vacs remote address to `127.0.0.1:9600` instead of `0.0.0.0:9600`, so only your
own computer can reach it.

## Development

You need Node.js 20 or later.

```
npm install
npm test            # builds, checks the bundled profiles, runs the end-to-end test
npm run validate    # Elgato's plugin validator
npm run package     # builds, then writes dist/com.ferrlab.vacs.streamDeckPlugin
```

To work against a running Stream Deck, link the plugin folder once with
`npx streamdeck link com.ferrlab.vacs.sdPlugin`, then after each `npm run build` reload it with
`npx streamdeck restart com.ferrlab.vacs`.

```
src/plugin.js       the actions (keys and dials)
src/vacs.js         vacs remote control client and call / station state
src/render.js       key and touch strip faces (SVG)
src/keysender.js    key injection for push-to-talk (bin/keysender.ps1)
src/profiles.js     layout of the bundled profile for each Stream Deck model
scripts/            build, profile, docs and image generators
test/               profile checks and the end-to-end test
com.ferrlab.vacs.sdPlugin/   the plugin as Stream Deck loads it
```

The end-to-end test runs the real plugin bundle against a fake Stream Deck host and a mock vacs
server. It never presses real keys: the key sender runs dry.

### Changing a profile

The layouts live in [src/profiles.js](src/profiles.js). Edit the table, raise that device's `rev`
(Stream Deck will not replace a profile it already installed, so a changed layout needs a new
file name), then run:

```
npm run profiles    # rebuilds the .streamDeckProfile files and the manifest's profile list
npm run docs        # redraws docs/profiles.md and the layout pictures
npm test
```

`npm run images` regenerates the icons and default key faces and needs `rsvg-convert` on the path.

### Releasing

```
npm version 0.5.0
git push --follow-tags
```

`npm version` writes the version to `package.json`, the plugin manifest and the bundled profiles,
commits and tags `v0.5.0`. Pushing the tag starts the release workflow, which tests, packages and
publishes `com.ferrlab.vacs.streamDeckPlugin` as a GitHub release.

## Credits and references

- **[vacs](https://github.com/vacs-project/vacs)** ([vacs.network](https://vacs.network)) by the
  vacs project, dual-licensed under MIT and Apache-2.0, is the application this plugin controls.
  The call and station logic in `src/vacs.js`, the key colours in `src/render.js` and the key
  code table in `src/keysender.js` are ported from the vacs client, so that a Stream Deck key
  behaves like its counterpart in the vacs window. All credit for vacs itself goes to its
  authors.
- [Stream Deck SDK](https://docs.elgato.com/streamdeck/sdk/introduction/getting-started) and its
  [profiles guide](https://docs.elgato.com/streamdeck/sdk/guides/profiles) by Elgato.
- [VATSIM](https://vatsim.net), the network vacs is made for.

Stream Deck, Elgato and VATSIM are trademarks of their respective owners.

## License

Licensed under the [Apache License, Version 2.0](LICENSE). [NOTICE](NOTICE) names the parts
derived from vacs, which are used under the same license.

The packaged plugin also contains the libraries it is built with. Their license texts are
collected at build time into `THIRD-PARTY-NOTICES.txt` inside the plugin.
