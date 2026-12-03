# vacs for Stream Deck

Stream Deck plugin (built for the Stream Deck +, works on any Stream Deck) for
[vacs](https://github.com/vacs-project/vacs). It talks to the vacs remote control
WebSocket API (`ws://127.0.0.1:9600/ws`), so keys behave exactly like the direct-access
keys in the vacs UI and stay in step with it.

Requires Windows 10+, Stream Deck 7.1+ and vacs 3.x with remote control enabled.

## Actions

| Action | Where | What it does |
| --- | --- | --- |
| Station | key | Same as a vacs DA key: call, answer when it rings, end, dismiss busy. On an own station it cycles the call source (next call only, default, off). Colours match vacs. |
| Push-to-talk | key | Holds a key (F13 by default) while pressed, so vacs PTT works with any window focused. Optional latch mode. |
| Answer / End | key | Answers the next incoming call (prio first), otherwise ends or cancels the active call. Shows caller and call timer. |
| Prio | key | Call prio for the next call, or radio prio. |
| Say Again | key | Replays the last transmission (press again to stop). |
| Station Browser | dial | Turn to scroll stations, push or tap to call / answer / end. Jumps to a station when it calls you. Filter with patterns such as `SBGR_* SBSP_*`. |
| Call Status | dial | Ringing / calling / in-call with timer. Push answers or ends. When idle: turn to choose the default call source, push to arm prio. |
| Volume | dial | Output, mic, click or chime volume. Push to mute. |

| Call Source | key | Shows the station you call from; press to cycle through your own stations. |
| Radio Link | key | TrackAudio / Audio for VATSIM link state (RX, TX, disconnected); press to reconnect. |
| Back | key | Returns to the profile you used before the vacs profile. |
| Open vacs Profile | key | For your normal profile: jumps to the vacs profile, blinks when a call comes in. |
| vacs Connection | key | vacs network status; press to connect, hold about 1 s to disconnect. |

## Bundled Stream Deck + profile ("vacs")

| | 1 | 2 | 3 | 4 |
| --- | --- | --- | --- | --- |
| Row 1 (most used) | PTT (Left Ctrl, radio PTT) | Answer / End | Say Again | Prio |
| Row 2 (less used) | Radio Prio | Call Source | Back (to your normal profile) | vacs Connection |
| Dials | Station wheel | Output volume | Mic volume | Ring / chime volume |

Rebuild it with `node scripts/make-profile.mjs`.

## Setup

1. In vacs, enable **Settings > Remote control**. The plugin uses `127.0.0.1:9600`; change it in
   any action's settings if you use another address.
2. Double-click `com.ferrlab.vacs.streamDeckPlugin` to install.
3. Drag a **Push-to-talk** key onto the deck. In vacs, open **Settings > Hotkeys**, click the PTT
   binding and press the Stream Deck key: vacs records it as F13. Use a second PTT key with F14 for
   radio PTT if you use radio integration.
4. Add stations: pick the station ID from the list in the key settings (it is filled from your
   vacs profile).

Notes

- Run vacs and Stream Deck at the same privilege level (both normal or both as administrator),
  otherwise Windows blocks the injected PTT key.
- The vacs remote API has no authentication. If you don't use a tablet or another PC as a remote,
  set the vacs remote address to `127.0.0.1:9600` instead of `0.0.0.0:9600`.

## Building

```
npm install
node scripts/make-images.mjs   # icons and default key images (needs rsvg-convert)
node scripts/make-profile.mjs  # Stream Deck + profile (dist/ and bundled in the plugin)
node scripts/build.mjs         # bundles src/ into com.ferrlab.vacs.sdPlugin/bin/plugin.js
node test/e2e.mjs              # plugin vs fake Stream Deck host and mock vacs server
npx streamdeck pack com.ferrlab.vacs.sdPlugin --output dist
```
