# Recording-mode plan

## SDD reference

`specs/practice-reliability-and-ux.md` — Recording, playback, and export
truthfulness, clause 1.

## Behavior

| Mode | Permissions | Saved result |
| --- | --- | --- |
| Voice + pitch (default) | Microphone only | Audio media plus full pitch review |
| Camera + voice + pitch | Microphone then camera | Existing composited local video plus pitch review |

## Acceptance

The UI defaults to voice + pitch and passes that explicit mode to the runtime.
The audio default never requests camera. Selecting camera preserves the existing
camera-denied audio fallback. Neither mode includes source-song audio.
