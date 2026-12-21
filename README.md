# Lampa Real-Debrid

A Lampa extension prototype for using a user's own Real-Debrid account with the Luxo player on Apple TV.

## Project goals

- Authenticate each user with Real-Debrid using its documented OAuth flow.
- Allow users to add and manage their own magnet links.
- Search catalogs of public-domain and openly licensed media.
- Resolve files through Real-Debrid and hand playback to the Lampa/Luxo player.
- Keep credentials out of public source code and never commit user tokens.

## Hosting

The browser-side Lampa extension can be hosted on GitHub Pages. GitHub Pages is static hosting and cannot run a Node.js backend. Any future server-side component must be hosted separately.

## Development status

Initial repository setup. OAuth flow, Lampa integration points, CORS behavior, and Luxo playback handoff still require verification against current official documentation and the target Apple TV build.

## Responsible use

This project is intended for public-domain, openly licensed, or otherwise authorized content only. It does not provide or endorse access to copyrighted content without permission.
