# Station plugins

On a Station with the Kontour catalog, choose **Apps → Discover → Kontour AI**. Installation requires a preview and approval. A listing gives a plugin no permissions.

| App | Workflow | Source |
| --- | --- | --- |
| [Meeting Notes](plugins/meeting-notes/) | Capture with consent, review a transcript and create follow-ups. | [1.2.0](https://github.com/kontourai/station-plugins/tree/meeting-notes-v1.2.0) |
| [Product Workshop](plugins/product-workshop/) | Choose a focus and test a product idea in chat. | [1.0.0](https://github.com/kontourai/station-plugins/tree/product-workshop-v1.0.0) |
| [Engineering Toolkit](plugins/matt-pocock-engineering/) | Clarify a decision, write a spec and review a breakdown before publication. | [1.1.0](https://github.com/kontourai/station-plugins/tree/matt-pocock-engineering-v1.1.0) |
| [Knowledge Library](plugins/knowledge-library/) | Find a decision and follow its connections back to the source. | [1.1.0](https://github.com/kontourai/station-plugins/tree/knowledge-library-v1.1.0) |
| [Project Board](plugins/project-board/) | Filter live Builder tasks by stage and find blocked work. | [1.0.0](https://github.com/kontourai/station-plugins/tree/project-board-v1.0.0) |
| [CI Guardian](plugins/ci-guardian/) | Watch main-branch CI, claim failing builds with worker leases and measure PR commit churn. | [1.0.1](https://github.com/kontourai/station-plugins/tree/ci-guardian-v1.0.1) |
| [Drops](https://github.com/kontourai/drops) | Prepare for timed product releases and watch availability. You check out. | [0.2.0](https://github.com/kontourai/drops/tree/v0.2.0) |

For a Drops sidebar app, enable **Plugin apps** in Station’s Feature Previews. Background checks need their own authorization. See the [catalog verification and setup notes](docs/verification.md).

[![Five illustrated workflows in Apps Discover](docs/discover/collection-after-dark-1440.png)](docs/verification.md#explore-a-plugin)

[Build an illustrated listing for your own catalog](docs/listings.md) using the same fields as Meeting Notes and Drops.

## Customize a plugin

Start with [Project Snapshot](templates/plugin-starter/) to build your own Project view. [Project Board](plugins/project-board/) adds filters and a responsive task layout using the same SDK hooks.

For a guided chat, start with [Product Workshop](plugins/product-workshop/). Edit the Skill and its focus options, update the content hash and test with your own agent. [Engineering Toolkit](plugins/matt-pocock-engineering/) shows how to compose several pinned Skills. For an interactive Project view, [Knowledge Library](plugins/knowledge-library/) shows the public record hooks and a responsive layout.

Meeting Notes exposes a **Team summary template** in its Station settings. You can also clone this repository and change the plugin's [layout](plugins/meeting-notes/layout.json), [compiler instructions](plugins/meeting-notes/agents/compile/agent.json) or [UI](plugins/meeting-notes/src). Use an isolated development Station to avoid replacing a working install.

Use Node 24 and the pnpm version in [package.json](package.json). From this repository root run the following commands.

```sh
npm run dependencies:ci
npm run check
pnpm exec playwright install chromium
npm run test:companion
station target
station plugin preview ./plugins/meeting-notes
station plugin install ./plugins/meeting-notes
```

The [plugin guide](plugins/meeting-notes/README.md) covers consent, speech setup, the companion and testing limits. Node, Python 3.9+ and Chromium are needed for the combined browser and native companion checks.

## Ownership and distribution

Station owns permissions, runtime services and installation. Its public SDK supplies authenticated clients, host UI and hooks. The plugin owns its domain workflow, presentation and optional browser companion. CI installs published dependencies from a frozen lockfile, [checks source imports](scripts/check-boundaries.mjs), builds and tests the package and runs the companion against simulated calls. This source check is a development guard. Installation and runtime security remain the host's responsibility.

The [Kontour catalog](distributions/kontour-default/manifest.json) selects explicit versions. Drops keeps a separate release history and test suite in its own repository. All sources use Git tags with an installable package at the repository root. This repository’s catalog tags point at the tree of the relevant plugin under `plugins/`. Never move a released tag. A tag names a version and carries no automatic trust. Station releases can ship a reviewed copy of this catalog. Updating this repository alone does not change a Station installation.

To qualify an addition, document a concrete workflow, inspect existing alternatives, test the install with normal consent, verify the main workflow on the packaged version, and record hardware and provider limits. Check stored data, references, grants and offline behavior before retiring the previous implementation. Keep unproven candidates out of the default catalog. See [candidate review](docs/candidates.md).

[Apache 2.0](LICENSE). Engineering Toolkit includes [MIT-licensed Skills](plugins/matt-pocock-engineering/LICENSE-MIT) by Matt Pocock. The three new packages started in [Station examples](https://github.com/kontourai/station/tree/a7469d01147fb99035716136819a155e74acc53b/examples). Meeting Notes originated in [Station](https://github.com/kontourai/station/tree/55b7427bdd10782aa05d0a189dd0ce6880b63ab5/examples/meeting-notes).
