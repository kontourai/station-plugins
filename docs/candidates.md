# Catalog review

| Candidate | Decision | Why |
| --- | --- | --- |
| Meeting Notes | Offer on demand | The packaged assistant adds consent-based capture, local speech and reviewed follow-ups to the original text example. Its app settings and SDK tests run outside Station. Keep the original ID for existing layouts. |
| Drops | Link the upstream release | It has a distinct timed-release workflow, a maintained plugin repository, a bundled tool server and its own tests. Keeping the upstream source prevents two copies drifting. |
| Meeting Transcription example | Leave out | It overlaps Meeting Notes. Check any remaining import, provider and migration needs before removing the demonstration. |
| Minimal layout and coding tutorial | Keep as learning material | They demonstrate the host contract. A second end-user listing would duplicate a starter. |
| Board | Evaluate separately | Existing boards carry saved placements and data. Verify upgrade, grants, offline access, restore and rollback before replacing a compiled pane. |
| Browser, Device, Home and Inbox | Defer | Extract only when a standalone plugin can preserve platform access, recovery, navigation and existing user state through public APIs. |

A build alone qualifies no app. Every version change needs evidence for the actual artifact, including failure handling and what remains untested. Retire obsolete code only after checking usage, data migration and rollback.
