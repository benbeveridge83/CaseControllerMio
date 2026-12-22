# AI Paralegal voice review

The floating panel opens silently. Use **Test audio** in private before enabling **Speak replies**. Typed questions also get spoken answers when this is on. Enable **Continuous** and tap the microphone for a conversation. Only a microphone turn can restart listening. The dashboard retains its manual read-aloud and editable dictation controls.

**Interrupt** cancels playback and starts listening. **Stop**, Escape or collapse ends the floating session and aborts any pending browser request. Saying “stop” while listening ends the session. This is turn-taking, so speaking over the assistant requires tapping Interrupt. Aborting a request cannot undo work the server already recorded.

## Confidentiality and approvals

- The browser must support local English playback. The app selects only voices it reports as local. On-device recognition is required unless the operator explicitly enables browser transcription for the session. That option can send audio to a browser vendor outside Mio's AI provider controls. Leave it off for confidential matters. Use text if a compatible local engine or language pack is missing.
- There is no new audio upload, recording, analytics or transcript storage layer. The text follows the existing authenticated agent path. Mio retains requests as assignments and can create proposed time entries. Stopping audio does not erase chat history or assignment records.
- Spoken answers can include names and case details. Nearby voices can trigger requests and no speaker authentication is performed. Use a private room or a verified headset. The operating system and browser select input and output. A change of devices ends voice mode when the browser reports it. Routes can change without a timely event, including a switch to the speaker. Hiding the page also disarms audio. Check the route again before resuming.
- The server filters advertised tools and enforces a separate allowlist at dispatch for voice turns, including signed navigation continuations. Only lookups, navigation and review-only email preparation are available. A voice turn cannot send an approved draft, approve or reject a draft, change the calendar, apply billing or update court records. The voice flag restricts the ordinary client flow and is not authentication. Existing server-side checks remain necessary for all clients.
- If a voice tool requests draft preparation or a blocked action, the panel prompts for on-screen review and stops continuous listening. An incomplete result gets the same treatment. Replies delayed more than a minute stay on screen. Speech is capped at approximately 2,000 characters. The full response remains visible.

## Synthetic verification

Run the following from the repository root with dependencies installed.

```sh
node --test tests/paralegal-{actions,agent,authz,controller,floating-panel,phase2,review-regressions,voice,voice-agent}.test.mjs
node --test --test-name-pattern='dashboard component|agent client posts' tests/paralegal-dashboard.test.mjs
```

Before confidential use, exercise a synthetic matter on the intended phone and headset. Verify the route with Test audio, check microphone pickup, try two turns, interrupt during playback, disconnect Bluetooth, hide the tab and deny microphone access. Verify the phone cannot be made to send a draft by saying “yes.” Device behavior and recognition accuracy require physical testing.
