# Scribe settings

Every change is saved immediately, except for the server address, which has its own button.

## Administration

**Administration settings → Scribe**

| Section | What it does |
|---|---|
| Ready for recordings? | Loads the models for speech recognition in the browser, see [below](#do-i-have-to-load-a-model). Checks HTTPS, the Text app, the Whisper model and your own server, and offers the fix where Scribe can do it itself |
| Preferred speech recognition | What users get unless they choose otherwise: built into the browser, Whisper in the browser, or your own server. As long as nothing is chosen, the browser's own comes first |
| Your own server | Address of a WhisperLiveKit server, e.g. `wss://whisper.example.org/asr`. Live sound goes to exactly this server, so it should be your own. Browsers block `ws://` if Nextcloud uses HTTPS. Nextcloud and the browsers of the users both have to reach it. **Start the server with `--log-level WARNING`:** WhisperLiveKit (0.2.29) otherwise writes everything people say into its log |
| Calls in Talk | Shows what is set up for transcripts of calls. Nothing to set here, see [Transcripts of Talk calls](talk-backend.md) |
| Templates for minutes | Word documents (`.docx`) with placeholders, see below |
| More accurate text after the recording | Optional speech service, see [speech-server.md](speech-server.md) |
| AI for texts | Which AI drafts minutes, suggests decisions and tasks during a call or a meeting, and tidies up dictations, see below |
| Words of your organization | Right spelling of names and technical terms for everyone |
| Without a connection | Whether browsers keep what is not stored yet, and whether Scribe opens without a connection, see [below](#without-a-connection) |
| Name of this Nextcloud in texts | What users call this Nextcloud |
| Speaking times | Whether the timeline above a transcript shows how long each person spoke |
| Consent | Whether users confirm before meetings and transcripts of calls that everyone has agreed, and before reading along that whoever is speaking has. In a hall nobody can ask everyone. If your rules want the consent of all people present there as well, tell your users |

**Background jobs have to run**, best by [cron](https://docs.nextcloud.com/server/latest/admin_manual/configuration_server/background_jobs_configuration.html), as Nextcloud recommends. They write the more accurate text, ask the AI, and delete what is only kept for a while, such as sound after 7 days. Without them, texts come late or not at all, and nothing is cleaned up.

### Do I have to load a model?

That depends on the browsers in your organization. Both models are loaded with a button under **Administration settings → Scribe**, once from huggingface.co to your Nextcloud. Browsers get them from there.

| Your users have | Whisper (80 MB) | Fewer mistakes in the browser (376 MB) |
|---|---|---|
| Chrome | Not needed, also not for the sound of a tab or a video call. It steps in if Chrome's own recognition does not work | A choice for strong computers |
| Firefox from version 160 on | So that nobody has to wait for Firefox's own download | Not possible |
| Brave | Needed for every language except English, for the sound of a tab, and until Brave has loaded its own | A choice for strong computers. This is where it helps most |
| Edge | Needed | A choice for strong computers. Not tried there yet |
| Firefox ESR and older | Needed | Not possible |

If the preferred speech recognition is not available, Scribe tries the browser's own, then Whisper, then the server.

**Fewer mistakes in the browser** is a second, more accurate model ([Cohere Transcribe 2.0 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), Apache License 2.0, unchanged files of [onnx-community](https://huggingface.co/onnx-community/cohere-transcribe-2.0-nano-ONNX)). It is off until you load it, and nobody gets it without choosing it:

- **What it brings**: clearly fewer mistakes than Whisper, for German and English. All other languages stay as they are. We have measured it on a Mac with an M1 Pro, with artificial voices in Chrome.
- **What it needs**: a good graphics card and Chrome, Edge or Brave from version 137 on. People find it in their personal settings. Scribe tries their computer first, and only offers the download if it may be strong enough.
- **What it costs**: the text comes a few seconds later. On your server it needs 376 MB, and while it is being loaded up to twice as much. Every browser that uses it loads the 376 MB once, so 100 people are about 38 GB.
- **Remove from the server** takes it away for everybody who has not loaded it yet.

### If browsers may not record

If your web server or a proxy sends a `Permissions-Policy` or `Feature-Policy` header of its own, it has to allow `microphone` and `display-capture` for your Nextcloud.

### Scribe in a window of its own

People can install Scribe from the address bar of Chrome or Edge. This needs nothing from you. If you do not want such windows, switch them off for the whole Nextcloud: `occ config:system:set theming.standalone_window.enabled --value=false --type=boolean`.

### Templates for minutes

Take your letterhead in Word and write placeholders where the text should go. A placeholder in a bullet point becomes a list.

| Placeholder | Filled by |
|---|---|
| `{{Title}}`, `{{Date}}`, `{{Time}}` (start – end), `{{Start}}`, `{{End}}`, `{{Duration}}`, `{{Participants}}`, `{{Transcript}}` | the transcript |
| `{{Agenda}}` | the agenda at the top of the transcript with the planned minutes, if the Agenda Bot was switched on in the call. Otherwise users can write something |
| `{{Summary}}` | the AI you have chosen, see below |
| `{{Decisions}}`, `{{Tasks}}`, `{{Open points}}` | the overview of the meeting or call, if people wrote something down there, otherwise the AI |
| `{{Notes}}` | the overview of the meeting or call, never the AI. If nothing stands there, users can write something |
| `{{Next meeting: When does the group meet again?}}` | the AI, following your instruction |

German names work too: Titel, Datum, Uhrzeit, Beginn, Ende, Dauer, Teilnehmende, Transkript, Tagesordnung, Zusammenfassung, Beschlüsse, Aufgaben, Offene Punkte, Notizen.

If a template has no section for something from the overview, for example for the notes, users see that before they create the document.

The example templates are in German for users with a German interface and in English for everyone else. They are only offered until you add your own.

### AI for texts

| Choice | What it means |
|---|---|
| Off | No text goes to an AI, and users do not see any button for it |
| AI of this Nextcloud | The default. Uses the task "Free text to text prompt" of another app. As long as there is none, it says "Waits for an AI", no text goes to an AI, and users see no button for it |
| Own server or service | Only for Scribe. Any server with the OpenAI interface: address, model and, if needed, a key. **What was said goes to this address**, whether it is in your organization or not |

For the AI of Nextcloud with "OpenAI and LocalAI integration" (other apps may offer the same task):

1. *Administration settings → Assistant* (its name on Nextcloud 35, Scribe links to it), part of that app: add a service and choose a model under **Text generation**. No other ability is needed.
2. On the same page, "Free text to text prompt" has to be switched on. If there are several services, choose the one for it.

An own server is asked by Nextcloud, not by the browser, so only Nextcloud has to reach it. The key is stored encrypted and never sent to a browser. For [Ollama](https://ollama.com), for example, enter `http://<server>:11434/v1` and the name of the model. “OpenAI interface” is only the name of a common standard, nothing goes to the company OpenAI unless you enter its address. *Save and test* says what is wrong: the key, the model, the address, the certificate, or that nobody answers. Scribe sets no limit for the length of an answer there. Models that think do so as much as the server lets them.

Both ways, Nextcloud answers in the background and starts such tasks about once a minute. It is faster with [workers](https://docs.nextcloud.com/server/latest/admin_manual/ai/overview.html#improve-ai-task-pickup-speed). A worker that is running notices a new address, key or model with the next text. Only if Scribe was installed, switched on or updated since it began, it does not know Scribe's tasks yet: they wait until it is started again. Nextcloud recommends to do that every minute anyway (`-t 60`). Scribe deletes request and answer as soon as they were used.

### Which model?

The quality depends on the AI model. In December 2026 we measured 14 open models that organizations can run themselves, with invented meetings, most of them in German. These wrote the best drafts:

| Model | Size (4 bit) | Good to know |
|---|---|---|
| Mistral 5 Nano | 53 GB | The best drafts, for a server with 64 GB or more. Always thinks: `low` is enough, see below. A licence of its own |
| Muse Glimmer 1.5 | 19 GB | For a graphics card with 24 GB. The fewest wrong statements. Always thinks: `low` is enough |
| Gemma 4 31B | 20 GB | For a graphics card with 24 GB. Does not need to think, so it answers faster |
| Gemma 4 26B | 18 GB | A little weaker, but much faster |
| Qwen 4 35B | 37 GB | For a server with 48 GB. Good drafts without thinking, but lower the temperature: `{"reasoning_effort": "none", "temperature": 0.3}`, see below. With its defaults, every tenth German answer had a Chinese word in it, this way none of 39. Scribe marks such words |

Smaller ones, such as Qwen 3.5 9B or gpt-oss 20B, invent more and need clearly more corrections. Very small ones (about 2 billion parameters) miss decisions and invent dates. For long meetings a larger model is worth it: in one test with a panel discussion of two hours, in which nobody was given a task, Qwen 3.5 9B wrote down 25 tasks and Mistral 5 Nano none.

#### For “Look through the text”

With this button below the overview, the AI reads a whole finished transcript and suggests decisions, tasks, open questions and notes. That asks more of a model than minutes do. Measured in December 2026 with seven models and invented meetings of one and two hours:

| | Decisions and tasks found | |
|---|---|---|
| **About 30 billion parameters or more** (Gemma 4 31B, Muse Glimmer 1.5, Qwen 4 35B) | 81 to 100 % | Good enough. In 4 bit they need a graphics card with 24 GB, Qwen 4 35B one with about 48 GB |
| Mistral 5 Nano | mostly 88 to 100 % | Good, but sometimes it thinks without an end. Then Scribe shows what it has found before, with repetitions |
| **8 to 20 billion parameters** (Ministral 3 8B, Qwen 3.5 9B, gpt-oss 20B) | about 40 to 90 % | Not good enough: they miss more and get more wrong, and some give two to three times as many suggestions |

Every model has mistakes. In a discussion in which nobody decided anything, all of them still suggested some decisions, mostly what others had decided elsewhere. So nothing gets into the transcript until somebody accepts it. An hour of conversation is about 8 tasks for the AI, two hours are 14. If Nextcloud starts one a minute, that takes about 9 and 15 minutes, with workers much less.

The app *OpenAI and LocalAI integration* allows 1000 tokens for each answer by default. That is not enough: many current models "think" before they answer, which mostly took them 1500 to 5000 tokens in our tests, and with the default nothing arrived at all. The AI "did not deliver a result" then. Others need up to 1500 tokens for a long conversation, otherwise the end is missing. So in the settings of that app, raise **Max output tokens per request** to 16000. If the model runs in Ollama, also give it room for 32000 tokens (`OLLAMA_CONTEXT_LENGTH`). On graphics cards with less than 24 GB it has 4000 by default, and a request of Scribe alone can take more than that.

Without thinking, answers come much faster. Depending on the model, they were just as good or missed a little more. To turn it off, enter `{"reasoning_effort": "none"}` under **Extra completion model parameters**. For models that always think, enter `low` instead of `none`.

#### For hints that something was decided differently later

If the suggestions are switched on, Scribe also asks the AI whether a decision or task was settled differently later in the meeting. Not every change is found. That depends on the model: a very small one (about 2 billion parameters) found none in our test. So read the entries before you pass them on.

### Without a connection

Until a recording is stored on the server, Scribe also keeps its text and sound in the browser of whoever records, encrypted. As soon as everything is stored, the copy is deleted. You can switch this off under **Without a connection**.

- **How long**: What cannot be stored is deleted after 30 days, as soon as somebody has opened Scribe in that browser twice, at least a day apart. If the server does not answer then, because there is no connection, a proxy answers for it, an update is running or nobody is signed in any more, the recordings of whoever has opened it stay for as long as that lasts, and the page says that they wait. Those of others go all the same. Whoever recorded something that was deleted is told. If you remove Scribe, nobody deletes these copies any more. They go with the data of the website in the browser.
- **Who can open it**: Each recording has its own key. To open it again, the browser needs the server and the signed-in user. Only while there is no connection, the browser has a key of its own as well, until the recording is stored.
- **Shared computers**: People should sign out and not only close the window. Until then, somebody with technical knowledge can read a recording in that browser that lost its connection, even for a while, and still waits. When somebody else opens Scribe there, that key is deleted.
- **Signing out**: Recordings that wait stay in this browser, encrypted, and are stored as soon as the same person has signed in and opened Scribe there again; nobody else can open them. Edge and Firefox delete them if the server asks for it, and Scribe asks people before, if they sign out on its page.
- **Signing in with SAML or OpenID Connect**: Signing out leads to another server, so Nextcloud does not empty the browser there. Scribe deletes its own keys itself, on whatever page somebody signs out. **What stays**: if the session is ended elsewhere (at that other server, by an administrator, or because its time is over), the browser only learns of it with the next page of the platform. Until then, whoever uses this browser without a connection still sees the page of Scribe with the name, and can read recordings that wait.
- **What it does not protect from**: Somebody at an unlocked computer, a copy of the browser profile while the user is signed in, or a harmful app on the same Nextcloud.
- **What anybody can see without a key**: That recordings wait, when they began and how large they are, but no name and no title.
- **Backup**: The private keys lie in the database, encrypted with the `secret` in `config.php`. Keep both. With another secret, waiting recordings cannot be opened until the right one is back. Scribe says so and does not throw the old keys away.
- **If a session ends during a recording**, the page stays open and goes on, so its text remains visible on the screen until somebody closes it. Nothing is sent until the same person signs in again.
- **Opening without a connection**: As soon as somebody has recorded something, or installed Scribe as an app, the browser keeps the program (about 15 MB, not over mobile data if the browser says so) and the page of the user, encrypted, with their name, settings and own words. After signing out nobody can open that page. Whoever only closes the window leaves it open for others who use this browser: without a connection they see that page, with name, language and own words, can read recordings that are not stored yet, and what they record goes to that account. It opens for 30 days after the last visit with a connection. It can be switched off by itself. Then every page of the platform deletes it, with a tiny script that is only loaded while it is switched off.
- **If something goes wrong** with opening without a connection (Scribe stays empty, or loads and loads): `occ config:app:set scribe starts_offline --value false`, or the switch. As soon as somebody opens any other page, such as Files, the browser is as before. If that does not help at once: close all windows of Scribe and wait five minutes, or start the browser anew. As long as a request is under way, browsers do not replace the worker behind it.
- **Before you remove Scribe**, switch this off and wait some days. Afterwards nobody can tell browsers to delete the 15 MB.
- **If you sign people out who sit still** (`auto_logout` in `config.php`): as long as somebody is heard, a recording counts as being there, in all tabs of that browser; if it is paused or silent, Scribe finishes and stores it shortly before `session_lifetime` is over, and only if storing fails somebody stays signed in for as long again, but never longer than an hour. What is missing then stays on the device, except in Edge and Firefox, which delete it with the sign-out, and where you have switched this copy off: there it is lost, and the page says before until about when it is still tried, and that “Copy text” saves the text. If the computer was asleep meanwhile, this begins when it wakes up. Somebody who types in Scribe during a recording counts as being there as well. A call in Talk counts only while words arrive or somebody types, and nothing is finished before.
- **Switched off**: Nothing new is kept. What already waits is still sent. If the connection breaks off, a recording can be lost.

## Personal

**Personal settings → Scribe**

| Section | What it does |
|---|---|
| Transcripts | Language suggested for new recordings, and the folder for transcripts |
| Where speech is recognized while you record | Automatic, only on this device, or only on the organization's server, if there is one. With "Only on this device" there is no more accurate text after a recording either. Only a recording that users import themselves goes to the speech service. Whoever chooses it while a recording still waits for that text keeps the text from the recording, and the sound is not sent. Only if there is no text at all, and the recording was begun before that choice, it still goes to the speech service, and the page says so. A recording that is running goes on as it began. Also applies to calls in Talk, whose captions count as the organization's server. There, the setting of whoever starts the transcript counts for everyone. The transcript itself is always in the files of the user |
| … and below it | Whether this browser is ready, or how large the download is that the next recording starts. **Load now** does that beforehand. Under *More about this*, what Whisper has loaded (80 MB) can be removed from the browser |
| Fewer mistakes while you record | A more accurate recognition for strong computers, only for this browser on this computer. It is there if your administrators have loaded it, see [above](#do-i-have-to-load-a-model). Reading along always keeps the fastest recognition |
| Own words | Names and abbreviations that Scribe often gets wrong, see below |

### The speech recognition built into the browser

It runs on the device only, and the browser loads what it needs once:

| Browser, on a computer | Download |
|---|---|
| Chrome | 100 to 150 MB for each language, from Google, without a question |
| Firefox from version 160 on | 140 MB for English, about 785 MB for all other languages it knows, from Mozilla. Firefox asks first, choose "Continue". Except for English, it is often better than Whisper. Not in the long-term version (ESR). It can be switched off under **Settings > AI controls** |
| Brave | Up to 700 MB, only for English, from Brave. Brave asks first. Not in private windows. It can be switched on and off under **Settings > Privacy and security > On-device speech recognition**, also if somebody has told Brave not to ask again. In all other languages, recordings use Whisper |

With **Load now** this can be done before the first recording. The browser goes on while you work elsewhere, and the page shows when it is ready. Until then, recordings use Whisper or your organization's server, if one of them is there.

### Own words

What a word does depends on whether Scribe knows how it is spelled wrongly:

| | While recording, in the browser, on your own server and in calls | In the more accurate text |
|---|---|---|
| Only the right spelling | Nothing. Only the capitals of words such as "ConnectX" or "GDPR" are corrected | With an own server or service, the word is more likely to be right, because the list is sent along. With the speech recognition of Nextcloud: as while recording |
| With a wrong spelling | Scribe always replaces it, as a whole word | The same |

So it is best to wait until a word stands wrong in a text, and not to guess. *Correct a word* above a finished transcript enters both at once, if you tick "Remember for the future". The words of your organization work in the same way.

### Transcripts from other programs and older recordings

- **Subtitle files** (SRT, VTT): every program says in another way who is speaking. Scribe shows the names it has found before anything is saved. We have not tried real files of every program yet. If yours is not read well, please [tell us](https://github.com/LexioJ/scribe/issues), without the file if it is private. A TXT file has no times, so it becomes a text without names.
- **Sound recordings from before version 1.5**: Scribe finds the one that belongs to a transcript by its name and time, where that is certain. It never renames or deletes these together with the transcript.

### Your microphone

**On a Mac**, set the microphone mode to "Standard" and not to "Voice Isolation": it is in the menu bar while you record. Such filters are made for calls and can cost words. On Windows, the same goes for "Voice focus" in the Studio Effects, if your computer has them.

## Stored values

App settings (`occ config:app:get scribe <key>`): `provider` (`webspeech`, `transformers`, `whisperlivekit`; not set: the browser's own first, then Whisper, then the server), `whisperlivekit_endpoint`, `require_consent`, `keep_unsent` and `starts_offline` (`true`, `false`), `speech_source` and `text_source` (`off`, `nextcloud`, `server`).

User settings (`occ user:setting <user> scribe <key>`): `language`, `default_folder`, `transcription_mode` (`auto`, `offline`, `server`).

## Removing Scribe

Disabling and removing are the same for Scribe until its files are deleted. Both end recordings that still wait for their more accurate text and delete the sound, and delete what the AI has not answered yet; whoever waits is notified once Scribe is back. Transcripts and minutes belong to the users and stay in their files. An update through the app store ends nothing.

Settings, the keys of your own servers (encrypted), own words, templates and five tables stay, because Scribe may come back. The keys alone go with `occ config:app:delete scribe speech_key` and `… text_key`. If Scribe is not to come back, remove the rest after `occ app:remove scribe`:

```sql
DROP TABLE oc_scribe_recordings, oc_scribe_call_notes, oc_scribe_call_documents, oc_scribe_sounds, oc_scribe_journal_keys;
DELETE FROM oc_migrations WHERE app = 'scribe';
DELETE FROM oc_appconfig WHERE appid = 'scribe';
DELETE FROM oc_preferences WHERE appid = 'scribe';
```

Your tables may have another prefix than `oc_`. Templates and the Whisper model lie in `data/appdata_…/scribe`; delete this folder and run `occ files:scan-app-data`.
