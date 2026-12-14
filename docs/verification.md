# Catalog verification

Tested on 14 December 2026 with temporary Station homes on macOS. The Station catalog source is under review. To try a plugin on a host without the source, use the Git URL in the [catalog](../distributions/kontour-default/manifest.json) in the install preview. Verify the revision and permissions yourself. A listing supplies no signature or automatic trust.

| Package | Git tag | Resolved commit |
| --- | --- | --- |
| Meeting Notes | `meeting-notes-v1.1.0` | [37710da](https://github.com/kontourai/station-plugins/commit/37710daa088688aa1d1576b5d4f8ab22a8e7fa47) |
| Drops | `v0.2.0` | [53a6893](https://github.com/kontourai/drops/commit/53a68937da240129b0d3efe5a860a192a0988b56) |

## Explore a plugin

![Discover with the Kontour AI source selected](discover/showcase-dark.png)

Select **How it works** on either illustration to see an example and check the setup before fetching the package. Open the [light theme](discover/showcase-light.png), [phone layout](discover/walk-after-dark-390.png) or [earlier text listings](discover/previous-dark.png) for comparison.

| Meeting Notes | Drops |
| --- | --- |
| ![Capture a call, check the transcript and review follow-ups](discover/walk-after-dark-390-Meeting-Notes.png) | ![Save a product, plan reminders and check out manually](discover/walk-after-light-390-Drops.png) |

## Installation

1. Start a fresh development Station with the default catalog. Open **Apps → Discover**. Both external packages appeared alongside the original seven starters. Neither was installed. Selecting **Kontour AI** showed only these two entries.
2. Open **How it works** with Enter. Read the steps and prerequisites. Press Escape to return focus to the illustration. Browsing and closing the walkthroughs made zero preview or install requests.
3. Choose **Review installation**. Check the version, Git revision, unverified source notice and requested permissions. In the earlier install test, declining access left Meeting Notes uninstalled.
4. Approve the requested permissions and reload. Each app kept its **Added** status. **Manage app** opened the Library. Disable the catalog under **Manage sources** to hide its listings. Existing installs have a separate removal flow.

The browser walkthrough used Chromium on Station revision `df37119c71` and the [catalog snapshot](https://github.com/kontourai/station-plugins/tree/e26cfe52c8c673679288379238f5dd9a0a365f84/distributions/kontour-default). Both themes fit at 390 and 1440 CSS pixels. The desktop Review buttons aligned and the phone buttons were 44 pixels tall. Search and clearing an empty result worked at 125% and 90% text size in Compact mode. The phone search input stayed at 16 pixels at 90%. Meeting Notes installed with default settings and Drops with feature previews enabled.

A separate local publisher added a [custom listing](listings.md) with four maximum-length steps. The text wrapped at 390 pixels with 125% text size. A second listing supplied a remote URL in place of the embedded artwork. Station kept that listing readable and reviewable, omitted its walkthrough and made no browser request to that domain.

## Meeting Notes

Run `npm run check` and `npm run test:companion` after the [development setup](../README.md#customize-a-plugin). The standalone package passed the import boundary check, typecheck, 51 tests, build, three Python tests and six simulated browser join and leave cases.

The installed Git tag was tested with Chromium and a temporary extension profile. A test-only localhost permission let the test connect the companion. The meeting page was simulated. A background join produced a Web Notification and a Station toast. **Open recorder** focused the prompt without requesting any media. With explicit confirmation, Chromium captured two different synthetic speech tracks. Local speech recognized them separately. Pause, resume, leave detection, automatic stop, transcript search and save to Knowledge passed. The switches aligned within a pixel with no horizontal overflow across six viewport widths from 340 to 1600 pixels.

| [Call prompt](after.jpg) | [Recording](recording.jpg) | [Review](review.jpg) |
| --- | --- | --- |
| ![Detected call](after.jpg) | ![Audio meters for mic and call](recording.jpg) | ![Searchable transcript with replay controls](review.jpg) |

The matching development build also exercised linked notes, edited follow-ups and calendar file generation. These checks used controlled model responses or isolated local models. They do not certify a production conferencing account, physical microphone, operating system banner, Windows companion or delivery of calendar alerts. See [setup and privacy limits](../plugins/meeting-notes/README.md).

## Drops

For a personal sidebar app, enable **Settings → Advanced → Feature previews → Plugin apps**. For scheduled tool checks, use a Station engine model connection with tool support and review the [unattended tool policy](https://github.com/kontourai/station/blob/main/docs/guides/agent-configuration.md#unattended-runs). Installing the plugin alone did not authorize background checks.

The test followed the [upstream smoke workflow](https://github.com/kontourai/drops/blob/v0.2.0/scripts/station-smoke.mjs) using the catalog install, a loopback scripted model and a fictional shop. Without Plugin apps, Station refused the personal app. Without a model, the Station Agent remained inactive. Without a grant, the scheduled check returned an indeterminate result and the Station log recorded a tool denial. Inspect the run before repeating any operation.

With the prerequisites in place, Station saved and reopened the personal app and served its pane bundle. The Agent tools recognized a synthetic variant, saved and retrieved the item, persisted a checklist choice, prepared four one-time reminders and one repeating restock watch, recognized position 12 in a waiting room and transitioned to the shopper’s turn.

The test operator separately granted the exact runtime stock-check tool to each of two temporary jobs. Running the restock watch recorded availability. A timed reminder then ran on its own, saved its result and disabled itself. The test revoked both grants, removed the temporary jobs and products and shut down the isolated Station. No live retailer, real purchase, production model or notification delivery was involved.
