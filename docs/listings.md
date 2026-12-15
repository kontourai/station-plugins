# Show people what your app does

A catalog can introduce an app before Station fetches its code. Tell a short story that ends with a result someone can check. Keep availability, permissions and install actions in Station’s review flow. A cover carries no publisher verification.

| [Meeting Notes](../plugins/meeting-notes/) | [Drops](https://github.com/kontourai/drops) |
| --- | --- |
| ![A recording becomes a note and a task](../distributions/kontour-default/art/meeting-notes.webp) | ![A countdown, parcel and reminder](../distributions/kontour-default/art/drops.webp) |
| Start with a conversation. End with a task you chose. | Start with a timed release. End with a reminder and a manual checkout. |

| [Product Workshop](../plugins/product-workshop/) | [Engineering Toolkit](../plugins/matt-pocock-engineering/) | [Knowledge Library](../plugins/knowledge-library/) |
| --- | --- | --- |
| ![Sketch and feedback](../distributions/kontour-default/art/product-workshop.webp) | ![Specification and tickets](../distributions/kontour-default/art/matt-pocock-engineering.webp) | ![Records and links](../distributions/kontour-default/art/knowledge-library.webp) |
| Try a new interaction. | Break a spec into tickets. | Trace a decision to the source. |

See [the rendered cards and phone walkthroughs](verification.md#explore-a-plugin) in Station.

## Make a listing

1. Copy an entry in [listings.json](../distributions/kontour-default/listings.json). Use your own package ID, display name, version and installable Git source. The description should say why someone would use it. Ordinary text listings still work.
2. Add an optional `showcase`. Write an `alt` description of the illustration, two to four `steps` with a short `title` and `detail`, and a `setup` sentence naming prerequisites and any consequential action. Use plain text. Keep the title outside the illustration so readers can resize it.
3. Put your own static 960 × 400 lossy WebP under `distributions/kontour-default/art/<id>.webp`. Use an opaque background, remove metadata and keep it under 48 KiB. For example, export an original illustration at that size, then run `cwebp -q 84 cover.png -o distributions/kontour-default/art/my-app.webp`. The adjacent SVG files are editable design sources only.
4. Run `npm run catalog`. It embeds the raster as base64 in `showcase.cover`, so browsing the listing needs no image server. Run `npm run check` to check this repository’s catalog and plugins. The Kontour source checks for Kontour-owned version tags. Your own source can use your own release policy.
5. Serve the generated `manifest.json` as a Station catalog or add its local path on a development Station. Check both themes, a phone width, keyboard access, closing the walkthrough, and the actual preview and consent flow. On hosts without showcase support, the description still needs to stand on its own.

The cover is optional for the catalog as a whole. A complete showcase needs all its fields. Limits are 160 characters for the alternative text, 60 per step title, 180 per detail and 240 for setup. The generated catalog stays within one MiB. Avoid credentials, private meeting text, screenshots with personal information and claims of elevated trust.
