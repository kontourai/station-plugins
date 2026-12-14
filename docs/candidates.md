# Catalog review

## How to qualify a change

1. Name the person, the task and the observable result. Check whether an existing app already solves it. A sample, an abandoned feature or a familiar name is insufficient reason to publish another app.
2. Trace the source and license. Use released SDK entry points. If an app needs a missing host capability, document the general capability and test its boundary before moving the app.
3. Install the proposed version from the catalog on a clean Station. Decline access, then review and install. Complete the task, read back the result after a reload and check what happens without prerequisites. Record package commits, test environment, observed failures and limits.
4. For a replacement, compare permissions, installed source identity, saved references and user data. Test offline recovery, upgrade, removal and rollback. Keep the old path available until people can recover their work. Retire an unused listing separately from deleting source or user data.

## First selection

| Candidate | Decision | Evidence |
| --- | --- | --- |
| [Meeting Notes](../plugins/meeting-notes/) | Offer on demand | A person can confirm a detected meeting, save separate call and microphone transcripts into Knowledge, review a linked note and decide which tasks to create. The team template is editable in settings. |
| [Drops](https://github.com/kontourai/drops) | Link the upstream release | A person preparing for a timed sale can plan reminders and recognize a waiting room. The maintainer already ships a tool server, pane and tests. Keep one release history. |

See [installation and workflow checks](verification.md) for the tested versions and limits.

## Station inventory

This source review covers the seven [bundled listings](https://github.com/kontourai/station/blob/80b247fa40ed562b30e8881f433b288647423b10/examples/registry/default.json), two overlapping examples and selected shell features. Repository references establish development dependencies. They cannot establish how many people use an app.

| Candidate | Decision | Reason and exit condition |
| --- | --- | --- |
| Minimal Workspace and Getting Started Starter | Keep as tutorials | They illustrate different host contracts, a single pane and a named layout. The lifecycle tests use Minimal Workspace. Ship no second end-user listing for either. |
| Demo Layout | Skip as a product | The two tabs teach plugin actions. Notes share one browser storage key across Projects. Before retiring the demo, preserve a way to recover those notes and keep equivalent host-action coverage. |
| Coding Starter | Skip as a product | Its files, terminal output and diff are sample data. A real code review app needs the active repository and an authorized review action. |
| Knowledge Docs Starter | Skip as a product | Its rows are samples. It opens chat without sending document selection and performs no ingestion, indexing or retrieval. |
| Smart Routing | Keep as a provider example | Its server code recommends a tier. It neither changes the model nor starts an Agent. A trusted server grant is hard to justify for that as an end-user app. |
| Matt Pocock engineering collection | Trial next | The [recorded local trial](https://github.com/kontourai/station/tree/80b247fa40ed562b30e8881f433b288647423b10/examples/matt-pocock-engineering) reached reviewed tickets. Verify an external package, attribution, tracker setup, approval before writes and behavior with missing tools. |
| Text-only Meeting Notes | Keep the existing test fixture during migration | The new plugin retains its ID. Test an existing install with saved layouts, agent grants, records and a changed source before promising an upgrade. |
| Meeting Transcription | Leave out | It sends speech to chat through the first supported provider, which can be a placeholder. Preserve provider selection and send-to-chat coverage before retiring the example. |
| Board | Evaluate separately | Test saved board data and placements, grants, offline access, restore and rollback before replacing a compiled pane. |
| Browser, Device, Home and Inbox | Defer | A candidate must preserve platform access, recovery, navigation and current user state through public APIs. The shell needs a working fallback when a plugin fails. |
