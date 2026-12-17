# Meeting Notes

Record with consent or import audio, check the transcript against separate Call and Mic tracks, and save a linked Knowledge note. Use the Library to ask a question about one transcript or the Ask tab for indexed excerpts across roots.

![Meeting Notes](https://raw.githubusercontent.com/kontourai/station-plugins/main/docs/after.jpg)

## Install

Install Meeting Notes from Station’s **Apps → Discover**, or preview and install the plugin folder with the [repository instructions](https://github.com/kontourai/station-plugins#customize-a-plugin). Add it to your apps or a Project. In Capture, choose a personal store or a store for the open Project. A [Knowledge store](https://github.com/kontourai/station/blob/main/docs/guides/knowledge.md) is needed to save. Compilation and questions need the compile Agent and a configured model. Search requires an embedding provider and explicit indexing.

## Customize without changing Station

Start with the **Team summary template** in Apps → Library → Meeting Notes
settings. For example, enter “List risks, decisions and the owner of each
follow-up.” Choose **Team template** in Capture. The preview shows the
instructions before you compile. Settings are shared plaintext on the Station.
Keep secrets out. Up to 1,200 characters are used.

| Owner | Responsibility | Where to customize |
| --- | --- | --- |
| Station core | Install consent, permissions, settings persistence, local speech tools and queues, Agent runtime, Knowledge roots and Tasks | Configure the existing services on your Station. No meeting-specific route or registry entry is required. |
| Public SDK | Authenticated clients, hooks and shared UI | [preferences](src/preferences.ts) reads manifest settings. [recording](src/recording.ts) calls `transcribeAudio`. [Capture](src/CaptureModal.tsx) writes records. [follow-ups](src/MeetingActions.tsx) uses `useCreateTaskMutation`. |
| Plugin | Capture and review, templates, model instructions, Library actions, record layout and reminder export | Edit [plugin.json](plugin.json), [layout.json](layout.json), [the compiler](agents/compile/agent.json) and [src](src/). Keep the compiler’s response keys in sync with [validation](src/compile.ts). |
| Optional companion | Call detection in the user's browser and native microphone activity | Extend [site detection](companion/meeting.js) or [desktop mappings](companion/native.py) and [the service allowlist](src/detection.ts). The bridge carries presence hints only. |

The running Station must expose the SDK speech client for audio and registered Knowledge root IDs for automatic saving. These capabilities are newer than the SDK 0.8.0 declarations. Missing speech support hides recording. A missing registration ID disables automatic saving. Use a separate development Station when editing an install with the same plugin ID.

## Record and review a meeting

Install the plugin with its `agents.invoke` grant. In **Apps → Library**, open
Meeting Notes settings and enable **Meeting assistant (Feature Preview)**.
You can also choose **Enable Meeting assistant** directly in Capture.
If you have no save location, choose **Create and use personal store**.
This creates an empty personal Knowledge store without importing files or
saving your draft.
Enable **Local speech** under **Settings → Advanced → Feature previews**
for recording or import and follow the [speech setup](https://github.com/kontourai/station/blob/main/docs/guides/local-speech.md)
to install the tools and English model on the selected Station. Both switches
start off. Paste, text upload and manual compilation remain available without
them. Capture refreshes both the plugin settings and the preview catalog.
Closing Capture, changing Station or observing a disabled or failed setting or preview
stops capture and cancels queued uploads. A running server operation may finish.

1. Open **Capture** over HTTPS or loopback in a browser with MediaRecorder.
   Get permission from everyone first. Choose **Record meeting** or respond
   to a call prompt. For remote calls, share a tab or screen **with audio**,
   then allow the microphone. Only audio is encoded. The browser keeps the
   sharing indicator active. If the picker offers no audio, turn off **Include
   tab or system audio** for an in-room microphone recording.
2. Wear headphones to keep remote speech out of the mic. Muting the meeting
   app leaves Station's microphone live. Use **Pause** in Station to exclude
   both sources. End with **Stop recording**. Ending the browser share or
   losing a track also ends capture. Check the [audio meters](src/MeetingVisuals.tsx)
   while people speak. Mic shows your microphone and Call shows the shared audio.
   If Call stays silent during remote speech, check the shared tab and its audio.
   The meters use local Web Audio samples. Recording can continue when meters
   are unavailable.
3. Audio goes to the selected Station, which can be a different machine.
   [The recorder](src/recording.ts) sends separate files for Mic and Call
   every 15 minutes, on pause and at stop. **Rolling transcript** shortens
   the interval to 30 seconds, increasing requests and recognition overhead.
   Four hours is the recording limit. Browser timers can run late. File
   boundaries can cut a word. Existing recordings can go through the same
   recognizer via **Import audio**. Selecting a file sends it
   immediately, with a 32 MiB and 60 minute limit. Use WAV, WebM, Ogg or
   MP4/MOV with a [supported audio codec](https://github.com/kontourai/station/blob/main/docs/guides/local-speech.md).
4. Keep Capture open. The [review player](src/ReviewAudio.tsx) holds the audio
   in memory. Download individual clips before leaving to keep them. Use
   **Retry failed audio** after fixing a problem. Search the lines, select
   one to play that clip at its timestamp, rename the sources, then choose
   **Append all to transcript** and edit the text. Mic and Call identify
   input channels. Multiple people on one channel share a label.
5. Choose a **Save location**. Personal stores belong to the Station operator.
   Opening Capture in a Project also offers its connected stores. Anyone with
   read access to the chosen store can see the full transcript and compiled
   notes. Switching stores clears automatic saving and leaves existing records
   where you saved them. Compilation sends text to the configured model,
   which may be remote. Choose a general, sales, engineering
   or custom summary. **Save and compile** saves the transcript before
   requesting a title, summary and action items. To automate this for one
   recording, start with an empty transcript and a selected registered root,
   then check **Save and compile automatically** before recording. It uses
   that root and template. Editing the draft or switching roots during capture
   leaves the recording for manual review. Failed recognition needs manual
   review too. Each successful compilation creates a separate note.
6. Expand an [action item](src/MeetingActions.tsx) below the compiled note
   in Capture. Review the wording, owner and date against the transcript.
   **Create Task** shares the edited title with the displayed Project. It
   keeps the transcript in its existing root and does not dispatch
   work. To set a calendar reminder, choose a local date and time, select
   **Download reminder**, then import the file into your calendar. The file
   requests an alert at the start of a 15-minute event. Calendar settings
   control delivery. A download alone schedules nothing.
7. In **Library**, select the raw meeting transcript and ask a question.
   [Meeting questions](src/MeetingQuestions.tsx) numbers the nonempty lines
   and asks for a supporting line number. The plugin displays the original
   transcript line and withholds answers without a valid citation. Check
   that the selected line actually supports the answer. Compilation and questions send text to the configured
   model, which may be remote and charge for usage. No follow-up runs on its own.

## Graph view

In **Library**, choose a Knowledge store. **Station (built in)** shows records and links directly from that store. A new store starts with an illustration. Save a transcript in Capture, then compile the note to see the link. Select a record to explore its sources.

**Graph source → Neo4j® database (optional)** reads a separate copy if your Station administrator has connected a Neo4j database. **Sync to database** copies IDs, titles, types, categories and links for the store. This can include private titles. Use **Station (built in)** to read the current store without syncing. Selecting another store resets the source to Station.

## Optional call detection

### Station Desktop preview

In **Capture**, turn on **Watch for meetings** and approve the session in the
Station window. Supported local desktop builds use Core Audio on macOS, WASAPI
on Windows and PipeWire or PulseAudio on Linux. No browser extension is needed.
Station shares only two signals with the app. A browser or a calling app is
using an input. Neither identifies a meeting. A muted call can be missed, and
using voice search can trigger a reminder. Opening a Meet link alone is insufficient.

Choose **Open recorder** in Station or snooze reminders for 30 minutes. Turn on
**System notifications** separately for banners while Station is in the background.
The watch continues when you leave Capture. Stop it with the same switch or quit
Station. Recording always requires a separate action. Keep Capture open while
recording. For recordings started from a reminder, **Keep recording** disables
the automatic stop after about a minute without activity. If monitoring fails,
stop the recording manually. Sharing remote audio depends on the device picker.
If it offers no audio, record the microphone alone or import a recording.

### Browser companion

Use Station in a Chrome or Edge tab in the same browser profile as Meet.
The companion cannot attach to the native desktop window. Joining a call
shows a reminder only after you connect Capture. Opening the Meet home
page or lobby leaves the recorder idle.

Choose **Set up call detection** in Capture for the steps. **Copy download link**
provides the versioned Meeting Notes ZIP. Open it in your browser and extract it.
Open `chrome://extensions` or `edge://extensions`, enable Developer mode, and load
[companion](companion/) unpacked. Keep the directory in place. In Station
select **Watch for meetings**, then click the extension on that Station tab.
Only connect a trusted Station. The **ON** badge indicates the watching tab.
The extension needs access to the meeting sites in its
[manifest](companion/manifest.json). It checks for in-call controls roughly
every three seconds. The Station page receives the service name, a random
session ID and whether desktop detection is connected. No call URLs, titles,
attendee names or media are sent by the extension.

The [browser detector](companion/meeting.js) looks for English leave controls
on Google Meet, Zoom, Teams, Slack, Webex and Discord. Site changes, hidden
controls, frames and translations can defeat these heuristics. To also look
for desktop calls, optionally register the [native host](companion/native.py)
for your current Chrome user with Python 3.9+ on macOS 14.2+ or Windows.
Copy the extension ID from Chrome and run from the repository root.

```sh
python3 plugins/meeting-notes/companion/install.py YOUR_EXTENSION_ID
```

On Windows use `py -3` in place of `python3`. Reconnect the extension after
installing. The host checks Core Audio process input activity on macOS or
the current user's microphone history in Windows ConsentStore. It reports
known active apps including Zoom, Teams, Slack, Webex, Discord and FaceTime
on Mac. A mic test can trigger a prompt. Muting, stale registry entries or a
helper process with a different name can mislead the detector. It never starts
a recorder. To remove it, remove the manifest printed at install and the
adjacent `station-meetings.py`. On Windows also remove `station-meetings.cmd`
and the current user's `Software\Google\Chrome\NativeMessagingHosts\ai.kontour.station_meetings`
registry key. Remove the unpacked extension in Chrome.

A detected call shows an **Open recorder** toast through the public SDK's
`useToast` hook. For a reminder while another tab or app has focus, turn on
**System notifications** under **Watch for meetings** and allow browser
notifications. Browser and operating system settings control delivery. The
system prompt omits the service name. Both prompts stay on this device and
[the plugin](src/detection.ts) never publishes call presence to the shared
Station notification feed. If permission is blocked, Station's toast and
the in-pane prompt still work.

Opening an alert takes you to the recording controls. Choose your audio
sources and **Record until I leave** or **Dismiss**. No alert starts
recording. The detector follows one
call at a time. After the signal disappears, choose **Keep recording** within
12 seconds to override auto-stop. Lost contact with the extension expires
after 45 seconds. A manual recording ignores call hints. Check the indicator
when leaving a meeting. Keep the pane open in its own tab. Closing or reloading
the pane loses unsaved audio and drafts. Reconnect after reopening.

## Verification and limits

Run the [repository checks](https://github.com/kontourai/station-plugins#customize-a-plugin) from the main branch. The browser tests exercise simulated leave controls. The Python tests exercise native messaging filters and framing. Real conference controls, hardware, operating system banners and calendar alerts need separate device checks. Desktop detection on Windows requires independent verification.

The recognizer labels channels. A shared track can include several speakers. Check names and dates against the audio. Saved text and provenance labels do not authenticate attendees. External edits to a record can invalidate a citation. Refresh Library after saving and reindex before searching new records. The optional external graph requires separate server setup.
