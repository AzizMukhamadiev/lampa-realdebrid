# Lampa Real-Debrid

Prototype v0.1.1 for Lampa (lampa.mx) and Luxo on Apple TV.

## Current scope

- Adds a Real-Debrid entry to the Lampa menu.
- Uses the Real-Debrid open-source OAuth device flow to create user-bound credentials.
- Checks the connected Real-Debrid account.
- Allows the user to add a magnet URI they are authorized to access.
- Selects video files, polls torrent status, requests an unrestricted link, and attempts playback through the Lampa Player API.

## Important limitations

- This is an early prototype and has not yet been tested on the exact lampa.mx and Luxo versions.
- Automatic public-index search is not implemented. Future provider adapters must use lawful public-domain/openly licensed catalogs or other content the user is authorized to access.
- Direct requests from Apple TV's embedded browser may be blocked by CORS. GitHub Pages is static hosting and cannot proxy API calls; if CORS blocks the requests, a separate backend will be required.
- The playback handoff through `Lampa.Player.play()` is provisional. Luxo compatibility must be verified on the target Apple TV.
- The initial UI uses browser prompts for magnet entry and torrent selection; a native remote-friendly UI is planned.

## GitHub Pages

1. Open repository Settings -> Pages.
2. Select **Deploy from a branch**.
3. Choose branch `main` and folder `/(root)`.
4. Save and wait for deployment.

Plugin URL:

`https://AzizMukhamadiev.github.io/lampa-realdebrid/plugin/lampa-real-debrid.js`

## Install in Lampa

1. Open Lampa -> Settings -> Extensions -> Add plugin.
2. Paste the GitHub Pages URL above.
3. Confirm and restart/reload Lampa if the menu entry does not appear.
4. Open **Real-Debrid** from the Lampa menu.
5. Choose **Connect Real-Debrid** and complete the displayed device authorization on another device.

## Security

- No shared private Real-Debrid API token is embedded in the public source.
- OAuth credentials are generated for the user and stored in local Lampa/browser storage.
- Treat third-party Lampa plugins as privileged JavaScript. Review source before installing.
- Never commit your Real-Debrid token, refresh token, client secret, or other personal credentials.

## Responsible use

Use only public-domain, openly licensed, or otherwise authorized content. This project does not provide or endorse access to copyrighted content without permission.
