# Scribe settings

Every change is saved immediately, except for the server address, which has its own button.

## Administration

**Administration settings → Scribe**

| Section | What it does |
|---|---|
| Ready for recordings? | Checks HTTPS, the Text app, the Whisper model and your own server, and offers the fix where Scribe can do it itself |
| Preferred speech recognition | What users get unless they choose otherwise: built into the browser, Whisper in the browser, or your own server |
| Your own server | Address of a WhisperLiveKit server, e.g. `wss://whisper.example.org/asr`. Browsers block `ws://` if Nextcloud uses HTTPS. Nextcloud and the browsers of the users both have to reach it. **Start the server with `--log-level WARNING`:** WhisperLiveKit (0.2.29) otherwise writes everything people say into its log |
| Calls in Talk | Shows what is set up for transcripts of calls. Nothing to set here, see [Transcripts of Talk calls](talk-backend.md) |
| Templates for minutes | Word documents (`.docx`) with placeholders, see below |
| More accurate text after the recording | Optional speech service, see [speech-server.md](speech-server.md) |
| Words of your organization | Right spelling of names and technical terms for everyone |
| Name of this Nextcloud in texts | What users call this Nextcloud |
| Speaking times | Whether the timeline above a transcript shows how long each person spoke |
| Consent | Whether users confirm everyone's consent before meetings, captions and transcripts of calls |

The Whisper model (80 MB) is downloaded once from huggingface.co to your Nextcloud. Browsers get it from there.

If the preferred speech recognition is not available, Scribe tries the browser's own, then Whisper, then the server.

### Templates for minutes

Take your letterhead in Word and write placeholders where the text should go. A placeholder in a bullet point becomes a list.

| Placeholder | Filled by |
|---|---|
| `{{Title}}`, `{{Date}}`, `{{Time}}` (start – end), `{{Start}}`, `{{End}}`, `{{Duration}}`, `{{Participants}}`, `{{Transcript}}` | the transcript |
| `{{Summary}}` | the AI set up in Nextcloud |
| `{{Decisions}}`, `{{Tasks}}`, `{{Open points}}` | the overview of a call in Talk, if people wrote something down there, otherwise the AI |
| `{{Notes}}` | the overview of a call in Talk, never the AI. Empty for other recordings, users can write something there |
| `{{Next meeting: When does the group meet again?}}` | the AI, following your instruction |

German names work too: Titel, Datum, Uhrzeit, Beginn, Ende, Dauer, Teilnehmende, Transkript, Zusammenfassung, Beschlüsse, Aufgaben, Offene Punkte, Notizen.

If a template has no section for something from the overview of a call, for example for the notes, users see that before they create the document.

The example templates are in German for users with a German interface and in English for everyone else. They are only offered until you add your own.

The quality depends on the AI model. In December 2026 we measured 14 open models that organizations can run themselves, with invented meetings, most of them in German. These wrote the best drafts:

| Model | Size (4 bit) | Good to know |
|---|---|---|
| Mistral 5 Nano | 53 GB | The best drafts, for a server with 64 GB or more. Always thinks: `low` is enough, see below. A licence of its own |
| Muse Glimmer 1.5 | 19 GB | For a graphics card with 24 GB. The fewest wrong statements. Always thinks: `low` is enough |
| Gemma 4 31B | 20 GB | For a graphics card with 24 GB. Does not need to think, so it answers faster |
| Gemma 4 26B | 18 GB | A little weaker, but much faster |
| Qwen 4 35B | 37 GB | For a server with 48 GB. Good drafts without thinking, but lower the temperature: `{"reasoning_effort": "none", "temperature": 0.3}`, see below. With its defaults, every tenth German answer had a Chinese word in it, this way none of 39. Scribe marks such words |

Smaller ones, such as Qwen 3.5 9B or gpt-oss 20B, invent more and need clearly more corrections. Very small ones (about 2 billion parameters) miss decisions and invent dates.

The app *OpenAI and LocalAI integration* allows 1000 tokens for each answer by default. That is not enough: many current models "think" before they answer, which mostly took them 1500 to 5000 tokens in our tests, and with the default nothing arrived at all. The AI "did not deliver a result" then. Others need up to 1500 tokens for a long conversation, otherwise the end is missing. So in the settings of that app, raise **Max output tokens per request** to 16000. If the model runs in Ollama, also give it room for 32000 tokens (`OLLAMA_CONTEXT_LENGTH`). On graphics cards with less than 24 GB it has 4000 by default, and a request of Scribe alone can take more than that.

Without thinking, answers come much faster. Depending on the model, they were just as good or missed a little more. To turn it off, enter `{"reasoning_effort": "none"}` under **Extra completion model parameters**. For models that always think, enter `low` instead of `none`.

## Personal

**Personal settings → Scribe**

| Section | What it does |
|---|---|
| Transcripts | Language suggested for new recordings, and the folder for transcripts |
| Own words | Right spelling of names and technical terms, and what Scribe writes instead |
| Where speech is recognized | Automatic, only on this device, or only on the organization's server. With "Only on this device" there is no more accurate text after a recording either. Only a recording that users import themselves goes to the speech service. Also applies to calls in Talk, whose captions count as the organization's server |
| Speech recognition in this browser | What is in use, loading a language pack, loading Whisper in advance |

## Stored values

App settings (`occ config:app:get scribe <key>`): `provider` (`webspeech`, `transformers`, `whisperlivekit`), `whisperlivekit_endpoint`, `require_consent` (`true`, `false`).

User settings (`occ user:setting <user> scribe <key>`): `language`, `default_folder`, `transcription_mode` (`auto`, `offline`, `server`).

## Removing Scribe

Disabling and removing are the same for Scribe until its files are deleted. Both end recordings that still wait for their more accurate text and delete the sound; whoever waits is notified once Scribe is back. Transcripts and minutes belong to the users and stay in their files. An update through the app store ends nothing.

Settings, the key of the speech server (encrypted), own words, templates and three tables stay, because Scribe may come back. The key alone goes with `occ config:app:delete scribe speech_key`. If Scribe is not to come back, remove the rest after `occ app:remove scribe`:

```sql
DROP TABLE oc_scribe_recordings, oc_scribe_call_notes, oc_scribe_call_documents;
DELETE FROM oc_migrations WHERE app = 'scribe';
DELETE FROM oc_appconfig WHERE appid = 'scribe';
DELETE FROM oc_preferences WHERE appid = 'scribe';
```

Your tables may have another prefix than `oc_`. Templates and the Whisper model lie in `data/appdata_…/scribe`; delete this folder and run `occ files:scan-app-data`.
