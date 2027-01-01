# Transcripts of Talk calls

In a call, moderators see a tab "Scribe" next to the chat. It writes the call down in a document that is shared in the conversation. Requires Nextcloud 35 with Talk 25 and the Text app. Nothing has to be set up in Scribe.

Where the text comes from, best first:

| Source | Needs | Names |
|---|---|---|
| **Captions of Talk (recommended)** | High-performance backend and the app `live_transcription` | Talk names the person for every sentence |
| WhisperLiveKit | Server address in Scribe's admin settings | From Talk's signals of who is speaking |
| Browser of the moderator | Nothing | From Talk's signals of who is speaking |

WhisperLiveKit needs a graphics card to keep up with a lively call. Measured with version 0.2.29 on an Apple M1 Pro and five artificial voices with hardly any pauses: with the small model the text was a minute late after three minutes, and what had not arrived at the end was lost. The large model (`large-v3-turbo`) got more German numbers right than the captions (95 instead of 84 % in single sentences), but needs about twice the graphics power of that computer for every call. Start it with `--log-level WARNING`, otherwise it writes everything people say into its log.

If a source fails during a call, Scribe moves on to the next one and says so. It returns to the captions as soon as they deliver again. Administration settings → Scribe → "Calls in Talk" shows what is set up.

## Recommended setup

1. **High-performance backend** for Talk. Mind the version of Janus, see the warning below. Without this backend, every person in a call permanently occupies a PHP process, so even three people can block a small server.
2. **A deploy daemon** for external apps (Docker): [Nextcloud manual](https://docs.nextcloud.com/server/latest/admin_manual/exapps_management/AppAPIAndExternalApps.html).
3. **The app "Live Transcription"**, version 3 or newer: [Nextcloud manual](https://docs.nextcloud.com/server/latest/admin_manual/ai/app_live_transcription.html). Set in its deploy options:
   - `LT_HPB_URL`: address of the backend, for example `wss://cloud.example.org/standalone-signaling/spreed`
   - `LT_INTERNAL_SECRET`: the *internal* secret of the backend, not the one entered in Talk

Capacity of the caption app, measured on an Apple M1 Pro without a graphics card: 1.5 GB of memory, almost 2 GB with eight people, and a third of a processor core for each person who is speaking. Silent people cost next to nothing. If the processor is too busy, the text falls behind the voices, and what has not arrived when the call ends is lost. Scribe says so during the call and after it. Such a warning means that the caption app needs more processor time, or a machine of its own. An AI on the same computer costs it extra: in one meeting of eight people it needed up to three and a half times as much while a local model answered.

> **Janus 1.4.6 and newer delivers no captions** with `live_transcription` 3.0.0 (as of 2026-12-25). It refuses the connection: "Invalid fingerprint (unsupported hash)". Talk still confirms the captions, so nobody is told. The image `aio-talk` contains such a version since 2026-12-18; `20261217_165717` with Janus 1.4.5 works.

> **One failed connection to the backend can stop the captions for everybody** (`live_transcription` 3.0.0, as of 2026-12-25). The caption app then waits for a lock that it holds itself. It still reports that it is healthy, but serves no conversation any more. The Nextcloud log says "Operation timed out" for `/api/v1/call/transcribe`. Restart the caption app. Until then Scribe uses its next source.

Keep the log level of the caption app at `INFO`. With `DEBUG` it writes what people say into its log.

## Recommended for German: fewer mistakes in numbers

In German, the caption app (`live_transcription` 3.0.0, as of 2026-12-28) sometimes leaves out words like "tausend", so "achttausend" becomes 8. One more setting of its speech model makes this rarer. Nextcloud does not offer it yet, so it has to be entered in the file `/ex_app/lib/asr_server.py` in the container of the app, in the function `build_recognizer()`:

```python
		decoding_method="greedy_search",
		blank_penalty=1.0,  # add this line
```

Then restart the container. Every update of the app takes the line away again. To go back, remove it and restart.

Measured with artificial voices and sound as in a call:

| | as delivered | with `blank_penalty=1.0` |
|---|---|---|
| German numbers that are right | 80 % | 85 % |
| Round thousands that are right | 14 of 32 | 28 of 32 |
| English numbers that are right | 97 % | 97 % |

It makes such mistakes rarer, it does not end them: in a test call afterwards, "etwa achttausend Euro" still became "etwa acht Euro". Do not enter more than 1: with 2 this sentence was right, but altogether fewer numbers were, and more of the other words were wrong.

In short English sentences, a few more of the other words were wrong (4.5 instead of 3.0 %). If your meetings are mostly in English, leave it as it is. Other languages and real people were not measured. The larger variants of the model (560 and 1120 ms) did not help with numbers. Compare amounts and dates in the minutes in any case.

## Check it

Start a call with two people, switch on the captions in Talk, and speak. If they appear, Scribe can use them. If they do not, look into the log of the backend for the message above.

## The first seconds are missing

The caption app hears a person only after it has asked the STUN server from the Talk settings. If no answer comes, it waits 5 seconds, at every start and for everybody who joins later. This happens every time if a firewall blocks `stun.nextcloud.com`. With an answer it takes less than 0.1 seconds.

- Enter a STUN server that the caption app can reach, or
- set `has_internet_connection` to `false` in `config.php`, if that is true for your server. Talk then no longer names `stun.nextcloud.com`.

The caption app reads the setting only when it starts, so disable and enable it afterwards.

## Encrypted calls

If end-to-end encryption for calls is switched on in Talk, no server can hear them. Talk still offers its captions, but they stay empty. Scribe then only uses speech recognition in the browser of the moderator. The transcript itself is not encrypted: it is stored in Nextcloud as readable text. Scribe says so before the start.

## Talk Desktop and the mobile apps

The tab of Scribe only exists in the browser. Talk Desktop and the mobile apps bring their own interface and do not load other apps ([known limitation](https://github.com/nextcloud/talk-desktop/issues/62)). So whoever starts a transcript, or works on the overview, joins the call in the browser. Everybody else can use any app: the text comes from the sound of the call, and they find the transcript and what was posted in the chat.

## Decisions, tasks, open questions and notes

Moderators can write them down while the call goes on. Notes are for everything important that fits none of the others. What they accept stands at the top of the shared transcript. This works without any setup.

- **Suggestions:** if an AI for texts is set up in Nextcloud, it can suggest decisions, tasks and notes. Each moderator has to switch this on. Then the text of the call goes to that AI, at most every five minutes, at once if they press "Look for suggestions now", and once more right after the call, so choose one that may read it. Suggestions nobody has decided on stay in the list after the call, as long as the browser tab is open. Scribe deletes every task afterwards. If the browser crashes before that, the server does it a day later. Measured with the local model `qwen3.5:9b`: about 20 seconds for each answer on an Apple M1 Pro.
- **Faster answers:** Nextcloud starts AI tasks about once a minute. A worker avoids the wait, see "Improve AI task pickup speed" in the [Nextcloud manual](https://docs.nextcloud.com/server/latest/admin_manual/ai/overview.html).
- **Several people:** whoever starts the transcript can let all moderators, or everybody with an account, work on the overview. While that is allowed, open suggestions, the state of the entries and the sentence with which one of them was changed later are kept in the database of Nextcloud, for a day at most. Without it they stay in the browser. In public conversations, those who join also get the right to edit this one document. They keep it after the call. They lose it if the invitation is taken back, or if they leave the conversation, while the transcript is running.
- **[Call Summary Bot](https://github.com/nextcloud/call_summary_bot):** if it is switched on in the conversation, Scribe posts the entries in its format, and the bot adds them to its summary after the call.
- **[Agenda Bot](https://apps.nextcloud.com/apps/agenda_bot):** if it is switched on in the conversation, its agenda stands at the top of the transcript and follows the call. There is nothing to set up in Scribe.

## The list of transcripts

The tab of Scribe stays in every conversation that has transcripts, also without a call. Everybody in the conversation with an account sees it. They find only documents there that stand in the chat; whoever made a document also sees it before.

- **What is stored:** which file belongs to which call of which conversation, who made it, start and end. No content, and nobody who took part. An entry disappears with the file, the conversation or the account. As long as a file is in the trash, it is only hidden.
- **Minutes** go into the chat only when somebody presses the button. The others can read them, but not change them.
- **Names:** if an appointment takes place whose location is this conversation, the transcript is named after it. Talk enters the location by itself when you plan a meeting from the conversation. Scribe asks the calendar of whoever starts the transcript.
- **Delete transcripts after the minutes are approved:** the entry then stays with the minutes. For good means also from the trash.

## What happens to the sound

Scribe neither records nor uploads the sound of a call, even if more accurate transcripts are set up for other recordings. The captions are made on your server, the other two sources work on your server or in the browser.
