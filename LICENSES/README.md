# Licenses of what Scribe brings along or loads

Scribe itself: AGPL-3.0-or-later, see `LICENSE`. For every script in `js/`, the file `.license` beside it names the packages in it and their licenses; the texts are here.

Two models for speech recognition are not part of the app. An administrator can load them, and the server hands them on to browsers, unchanged:

| Model | By | License | Files |
|---|---|---|---|
| Whisper Base | OpenAI | Apache-2.0 | [Xenova/whisper-base](https://huggingface.co/Xenova/whisper-base) |
| Cohere Transcribe 2.0 Nano | Cohere Labs | Apache-2.0 | [onnx-community/cohere-transcribe-2.0-nano-ONNX](https://huggingface.co/onnx-community/cohere-transcribe-2.0-nano-ONNX) |

The voice with which a computer is tried was made by a computer with VoxCPM2 (Apache-2.0).
