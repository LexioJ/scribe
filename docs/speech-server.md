# Speech server for more accurate transcripts

Scribe can send a recording to your own server after a meeting and replace the live text with a more accurate one, including who spoke. This is what people get from it:

- **A better text a while after the meeting**, with punctuation and with the voices told apart. The topics and headings they have put into the transcript stay in their place
- **Text from audio and video files** they have already
- **An answer if nobody has spoken**: if the server hears no voice either, Scribe says so and does not go on trying

You do not need a speech server for the text during a meeting, for the sound of a tab in Chrome, or for opening transcripts of other programs (SRT, VTT). Without one, nobody tells the voices apart: people click whoever is speaking.

Tested with [ScribeCrate](https://github.com/hwdsl2/scribecrate) and German recordings.

## Start it

Create a file `env` that only you can read:

```
WHISPER_MODEL=large-v3-turbo
WHISPER_LANGUAGE=de
WHISPER_THREADS=6
WHISPER_DIARIZATION=true
WHISPER_DIARIZE_EMBEDDING_MODEL=nemo_en_titanet_small.onnx
WHISPER_DIARIZE_THRESHOLD=0.6
WHISPER_CONDITION_ON_PREVIOUS_TEXT=false
WHISPER_DISABLE_USAGE_COUNTS=1
WHISPER_API_KEY=<a long random text>
```

```bash
docker run -d --name scribe-stt --restart=always --env-file env \
    -v scribe-stt-data:/var/lib/whisper -p 9000:9000 hwdsl2/whisper-server
```

The first start downloads about 1.7 GB from Hugging Face. Set `WHISPER_THREADS` to the number of fast processor cores. Only Nextcloud needs to reach the server, so do not open it to the internet, and use HTTPS if it runs on another machine.

Then enter in Nextcloud, under Administration settings → Scribe: address `http://<server>:9000/v1`, model `large-v3-turbo`, and the key. Enter the final address: Scribe follows no redirection, so that no recording goes to a server you have not chosen.

## Why these settings

- **Usage counts:** the server reports anonymous numbers to its author unless told not to.
- **Voices:** the preset model is trained on Mandarin. It heard eight people where three were speaking.
- **Threshold:** lower finds more people, higher fewer. No value fits everything. In a video call with four or five main speakers, 0.6 found eleven voices within seven minutes, and 0.8 found nine in 23 minutes. In a discussion on a podium, 0.6 was right and 0.7 made two people one. Use 0.6 for people in one room and 0.8 for video calls. Users can join voices in Scribe, but not separate them.
- **Previous text:** with the preset, the server skipped 15 seconds of speech twice in 20 minutes. With `false` it skipped nothing in the part measured again (7.5 minutes, artificial voices).

## Through Nextcloud instead

With Nextcloud 35, the app "OpenAI and LocalAI integration" can use the same server, so that other apps can use it as well. Other apps may offer the same task; this one is an example.

**Scribe needs the task "Generate subtitles"**, because only there the text has times, which put it to the right people and sections. The similar "Transcribe audio" has no times. Scribe does not need it, and it is not enough.

1. *Administration settings → Assistant* (its name on Nextcloud 35, Scribe links to it), part of "OpenAI and LocalAI integration": add a service with address, key and, under **Audio transcription**, the model. No other ability of the service is needed. This one offers both tasks.
2. Raise the request timeout of this service, for example to 3600 seconds. The preset 240 is too short for long recordings.
3. On the same page, "Generate subtitles" has to be switched on. If there are several services, choose this one for it. Otherwise Nextcloud takes the first, which may be another one than you think.
4. *Administration settings → Scribe → More accurate text after the recording*: choose "Speech recognition of this Nextcloud". If something is missing, it says there what it is. After switching a task on, Nextcloud can take up to a minute to notice.
5. *Test with a short sound* sends two tones, no voice, and says whether subtitles come back.

The direct way is better if only Scribe uses the server:

| | Directly | Through Nextcloud |
|---|---|---|
| Own words (names, technical terms) | the server gets them and mostly spells them right | the server does not get them. Only the replacements work |
| Times | for each word | for each subtitle, up to 30 seconds long. If two people speak in one, all of it goes to one of them |
| Voices told apart | yes | only if the server writes them into the subtitles. ScribeCrate does |

## What to expect

On an M1 Pro without a graphics card, a recording takes about a third of its length, so up to 20 minutes for one hour (a discussion of 58 minutes took 13.5), and 2 GB of memory. Scribe waits up to one hour for the answer, so very long recordings need a faster computer or the `:cuda` image with an NVIDIA card. Quick changes of speaker are sometimes missed.
