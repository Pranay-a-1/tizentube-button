# TizenTube Button

Makes the YouTube button on a Samsung remote open [TizenTube](https://github.com/reisxd/TizenTube) instead of Samsung's YouTube app. No root needed.

It can also start [Overlay Clock](https://github.com/Pranay-a-1/tizen-overlay-clock) after the TV powers on.

![The app's page with its on/off switch](docs/switch.png)

## Why I made it

I use TizenTube on a Samsung Smart Monitor M7, mainly to get rid of Shorts. The remote's YouTube button always opened the original YouTube app, and Samsung has no setting to change that. I wanted the button to open TizenTube, and to do nothing if I ever removed TizenTube, without needing a PC or phone to be on.

## What the button does

| Situation | Result |
|---|---|
| TizenTube is installed | YouTube shows for a few seconds, then TizenTube opens and YouTube is closed |
| TizenTube is still starting, just after power-on | YouTube is closed; press again a little later |
| TizenTube was installed and you removed it | YouTube is closed, so the button does nothing |
| TizenTube was never installed | YouTube opens as normal |
| The switch in the app is off | YouTube opens as normal |

## Install

1. Install TizenTube first and check that it opens. If it doesn't, see [below](#tizentube-on-a-2025-samsung-what-fixed-it-for-me).
2. Download `TizenTubeButton.wgt` from [Releases](../../releases) and install it with [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung). I used a Samsung certificate with the **Partner** option.
3. Open TizenTube Button once. It should say "Working". Press Back to close it.

After a power cut it starts by itself. On my monitor that takes about a minute and a half; until then the button opens the original YouTube.

## Tested on

**Version 1.4.0 has not been tried on a TV yet**, only in a simulated one. The version before it (1.3.1) works on my 43" Samsung Smart Monitor M7 from 2025 (LS43FM700UWXXL) with TizenTube Cobalt 2.1.1, including after a power cut. New since then, so only simulated: the on/off switch, remembering TizenTube, ignoring YouTube started in the background, and what happens when TizenTube is missing.

If you try it, please open an issue and say which model you have and whether it worked.

## Known limits

- You see the original YouTube for a few seconds. The button itself can't be remapped without root, so the app reacts to YouTube starting.
- While Overlay Clock is showing, the TV reports every app as "not visible". The app then can't tell a button press from YouTube being started in the background, which [some TVs do](https://github.com/reisxd/TizenTube/pull/770). If TizenTube ever opens by itself, please open an issue with the log.
- Opening Samsung's YouTube in any other way, such as from its icon or by casting to it, also switches to TizenTube. Turn the switch off when you want the original app.

## How it works

A small background service asks the TV's own local API (port 8001) twice a second whether YouTube is running. When it starts, the service opens TizenTube with `tizen.application.launch` and closes YouTube through the same API.

The service talks only to the TV itself and sends nothing to the internet. It has a read-only log at `http://<TV IP>:8199/status`, which anyone on your network can open. The switch can only be changed from the TV.

## TizenTube on a 2025 Samsung: what fixed it for me

The standard TizenTube Cobalt 2.1.1 package did not work on my monitor. Others found and reported these fixes first; this is only what worked for me.

1. **"A network error has occurred"**: the player can't reach TizenTube's proxy on `127.0.0.2`. It worked with the TV's own network address instead. Reserve a fixed IP for the TV in your router, then turn on **Use the TV's network address for the TizenTube proxy** in Apps2Samsung's TizenTube settings and reinstall. I changed the address in the package by hand, and [others report](https://github.com/reisxd/TizenTube/issues/807) that the setting does the same.
2. **The original YouTube opens instead of TizenTube**: both share one player slot. Changing `nativeID` in `config.xml` to `com.samsung.tv.cobalt-app-test` fixed it, as proposed in [TizenTube PR #770](https://github.com/reisxd/TizenTube/pull/770).
3. **Network error just after power-on**: the proxy isn't up yet. Wait a minute or two and open TizenTube again.

## Build and test

```sh
scripts/build.sh            # makes dist/TizenTubeButton.wgt
node test/service.test.js   # runs the service against a simulated TV
```

## Credits

Written with [Claude Code](https://claude.com/claude-code) for my own monitor. This is an independent project, not connected with TizenTube, Samsung, YouTube or Google. [MIT licence](LICENSE).
