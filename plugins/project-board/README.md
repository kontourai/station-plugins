# Project Board

Open **Apps → Discover → Kontour AI → Project Board**, review the package and approve installation. Add the layout to a Project with Builder runs. The existing Board stays available alongside it.

![Five stages and a blocked task in Station](../../docs/discover/project-board.png)

Select a stage to focus on its tasks. **Needs attention** finds blocked work and failed checks. Search also matches the reason for a block. **Clear filters** restores the overview. Select a card to return to its Project.

| All active stages | Find the blocker |
| --- | --- |
| ![Stacked stages on a phone](../../docs/discover/project-board-phone.png) | ![Needs attention selected with one matching card](../../docs/discover/project-board-attention.png) |

## Customize

Change [the view](src/index.tsx) or [its styles](src/board.css). The public Station SDK provides the selected Project, its operating state and navigation. The published Console UI library groups the tasks. The plugin holds filters in memory and reads existing work. It creates no separate task store, modifies no tasks and imports no Station internals. It requests only the navigation contribution. For a smaller example start with the [template](../../templates/plugin-starter/).

## Build and release

From the repository root run `npm run dependencies:ci`, `npm run check` and `npm run package:board`. Preview `dist/project-board` on an isolated Station. This directory contains the license, manifest, layout, JavaScript and CSS. Console UI ships inside the JavaScript. The host supplies React and the SDK. Installation needs no dependency download.

The catalog Git tag points at the plugin subtree. For an offline release, tag the **reviewed repository commit** with `project-board-release-v<version>`. The [release workflow](../../.github/workflows/release-board.yml) builds with a frozen lockfile, tests the plugin and publishes `project-board.json` with its Sigstore provenance in `project-board.sigstore.json`. Verify the digest and signing workflow before selecting the release for Station. Neither tag authorizes installation or permission changes. Publish a new version for any correction.
