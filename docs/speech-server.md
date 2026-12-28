# Speech server for more accurate transcripts

Scribe can send a recording to your own server after a meeting and replace the live text with a more accurate one, including who spoke. Tested with [ScribeCrate](https://github.com/hwdsl2/scribecrate) and German recordings.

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

With Nextcloud 35, the app "OpenAI and LocalAI integration" can use the same server. Add it there as a service for speech recognition, then choose the speech recognition of Nextcloud in Scribe. Voices are told apart this way, too.

## What to expect

On an M1 Pro without a graphics card, a recording takes about a third of its length, so up to 20 minutes for one hour (a discussion of 58 minutes took 13.5), and 2 GB of memory. Scribe waits up to one hour for the answer, so very long recordings need a faster computer or the `:cuda` image with an NVIDIA card. Quick changes of speaker are sometimes missed.
