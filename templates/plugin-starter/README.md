# Project Snapshot starter

Use this small Project layout to build a read-only view without changing Station. It reads the current Project and counts its Builder tasks through the [public SDK](src/index.tsx).

1. Use Node 24 and the repository's pinned pnpm. From the repository root run `npm run dependencies:ci` and `npm run check`.
2. Confirm an isolated Station with `station target`. Run `station plugin preview ./templates/plugin-starter`, then `station plugin install ./templates/plugin-starter`. Review the navigation permission before you approve.
3. Add **Project Snapshot** to a Project. Compare the count with its Builder activity. Try another Project and an empty one.
4. Copy this folder without generated files into a new folder under `templates/`. Use the folder name for the name in both manifests and the slug in both layout declarations. Change the layout name, display name and description. Keep the tab component key in sync with the export in [src/index.tsx](src/index.tsx).
5. Run `npm run check:boundaries`, then typecheck and build the copy with `pnpm exec tsc --noEmit -p templates/<name>` and `npm run build --prefix templates/<name>`. Preview it under its new identity.

Station owns selection, access checks and navigation. Keep display logic in your plugin. Use [Project Board](../../plugins/project-board/) for a responsive example with tests and [the listing guide](../../docs/listings.md) when you want to publish a catalog entry.
