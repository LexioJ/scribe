<p align="center"><img src="docs/images/logo.svg" width="120" alt="Scribe logo"></p>

# Scribe - Meeting Transcripts and Minutes for Nextcloud

🎙️ **Speak, read along, share the minutes** - Scribe turns meetings, dictations and lectures into text, right inside your Nextcloud

[![Version](https://img.shields.io/github/v/release/LexioJ/scribe?label=version&color=blue)](https://github.com/LexioJ/scribe/releases)
[![License](https://img.shields.io/badge/license-AGPL--3.0-green)](LICENSE)
[![Nextcloud](https://img.shields.io/badge/Nextcloud-34%20%7C%2035-blue)](https://nextcloud.com)

**Be part of the conversation instead of busy taking notes.** Scribe writes along while you talk and shows who said what. When the meeting is over, the minutes are nearly done: decisions, tasks and deadlines, drafted in your own Word design, with the quotes to check them at a glance. And privacy comes first: the live text is created right in your browser or on your own server, not in somebody else's cloud.

![A short film: during a meeting, the pen of the Scribe logo writes down what four people say, and beside it a decision and tasks. Afterwards the finished transcript shows who spoke when.](docs/images/scribe-in-action.gif)

---

## ✨ Why Scribe?

### **For End Users**
- 🎯 **One question to start** - Meeting, dictation or reading along? Scribe takes care of the rest
- 📝 **Live text you can edit** - The transcript is a normal Nextcloud Text document, even while you record
- 👥 **Names instead of "Speaker 1"** - Pick people from your contacts or type any name
- ✅ **Decisions and tasks beside the text** - Written down with one click while you talk
- 📄 **Minutes in minutes** - Summary, decisions and tasks as a Word document, checked by you
- ♿ **For everybody** - Works without a mouse, tells screen readers what changes, and fits into enlarged windows

### **For Administrators**
- 🔒 **Privacy first** - Live speech recognition runs in the browser or on your own server
- 🎨 **Your letterhead** - Upload Word templates with placeholders
- 🏷️ **White-label ready** - Users only read the name your organization uses for Nextcloud
- ⚙️ **Works without a server** - A speech server is optional and adds accuracy and speaker recognition

---

## 🚀 Key Features

### 🎙️ Three Ways to Record

![Start page](docs/images/start.png)

- **Meeting**: Several people speak, and the transcript shows who said what
- **Dictation**: Only you speak, and the text writes itself. Continue a finished one whenever you like
- **Read along**: Large text for lectures and for people who are hard of hearing. You can look back at any time while somebody goes on speaking, with ← and → from passage to passage. It tells whether nobody speaks or the text is only late. Nothing is saved until you choose "Keep text", and no sound, and Scribe asks before the rest is gone

Record the microphone, a browser tab, a video call, or both together. You can keep the audio, too, except when reading along, or record audio only. Pause whenever you like. A small meter shows whether the microphone hears you well.

**On a Mac**, set the microphone mode to "Standard" and not to "Voice Isolation": it is in the menu bar while you record. Such filters are made for calls and can cost words. On Windows, the same goes for "Voice focus" in the Studio Effects, if your computer has them.

**The meeting is in an app, not in the browser?** Google Chrome on macOS (14.2 or newer) and Windows can share the sound of the whole computer: choose "Browser tab or video call", then "Entire Screen" in Chrome's dialog, and turn on "Share with system audio", which is off at first. Scribe then hears everything the computer plays, also other programs. macOS may ask for a permission. We have tried this on macOS with a video in another browser, not on Windows and not with apps such as Teams

**Already have a recording?** Turn an audio or video file into a transcript with names and minutes, from your device or from Files. This needs a speech service, see "More Accurate Text Afterwards" below

![Reading along](docs/images/captions.png)

### ✅ Decisions, Tasks, Questions and Notes

![A meeting while it is recorded: people, text, and the overview](docs/images/recording.png)

- **Beside the text**: Write down with one click what counts. Scribe proposes the latest sentence that sounds like it, for a task also who does it and by when. If it does not know who is speaking, it proposes nobody
- **Suggested by the AI, if you like**: Only after you have switched it on, which also counts for later recordings, and only what you accept gets into the transcript. A sign shows that the AI is reading along
- **Nothing written down? Look through the text afterwards**: The AI reads a finished transcript once, also an old one or that of a call, and suggests decisions, tasks, open questions and notes. This takes some minutes, and you can go on with something else in Scribe. [Which AI models are good enough](docs/SETTINGS_GUIDE.md#which-model)
- **Without the mouse**: One key each for a decision, a task, an open question and a note, more for the people and the pause. Press `?` to see them. Whoever has switched keyboard shortcuts off in Nextcloud has none here either
- **Afterwards as well**: The overview stands beside every finished transcript with names. A click on the time shows what was said
- **Into the minutes**: Word for word. Or copy the overview into an e-mail or the chat of another program
- **For every meeting**: On site, or a video call. In calls in Talk it stands next to the chat, see below

![The AI has looked through a finished transcript: suggestions on the right, and the sentence that was said about one of them in yellow](docs/images/look-through.png)

### 👥 Who Speaks When

![Voices without a name, each with "That's me"](docs/images/names.png)

- **Timeline**: One row per person. Click it to read what was said there. It is open right away if several voices have no name yet, and for calls in Talk
- **Naming**: "That's me" takes one click, also during the recording. For everybody else click the person and choose someone from your contacts, with avatar, or enter any name
- **Joining**: If two voices turn out to be the same person, give them the same name
- **Correcting**: A sentence stands under the wrong name? Click the name in the text and choose the right person: only here, from a certain sentence on, or for the whole voice
- **Speaking times**: Off by default, because they can count as monitoring of employees. Administrators can allow them

### 📤 Share and Delete

- **Sharing**: Let colleagues or a group read a transcript or its minutes with one click on their name, for reading only. Links and other options are in Files
- **Deleting**: Right in the list of transcripts, after a question

### 📞 Calls in Nextcloud Talk

![Overview of a call in Talk](docs/images/talk.png)

- **A tab next to the chat**: Moderators let Scribe write along with one click. The name above every sentence comes from Talk
- **Shared right away**: Everyone in the conversation reads along and can correct the text
- **Decisions, tasks, open questions and notes at a glance**: Write them down with one click, tasks with a person and a date if you like, or let the AI suggest some, with who and by when, and correct what it got wrong. After the call you go through what is still open. They go into the chat one by one or all together, also for the [Call Summary Bot](https://github.com/nextcloud/call_summary_bot)
- **The agenda at the top**: If the [Agenda Bot](https://apps.nextcloud.com/apps/agenda_bot) is switched on in the conversation, its agenda stands above the transcript, with the time at which each item began, and the tab says where the meeting is and how its time stands: "2 of 4: Hiring · 6 of 10 min"
- **Work on it together**: Let the moderators or everyone review, correct and post them. You see who is writing down what, and Scribe says if it stands there already
- **All meetings of a conversation in one place**: The tab lists every transcript with its minutes, named after the appointment in the calendar. Minutes go into the chat with one click
- **No recording**: The sound of a call is not stored anywhere

Works without any setup in the browser of the moderator (Talk 25, Nextcloud 35). For the best result, set up the captions of Talk: [docs/talk-backend.md](docs/talk-backend.md).

### 📄 Minutes from Your Word Template

![Checking the draft of the minutes](docs/images/minutes.png)

- **Your design**: Upload any number of `.docx` templates with placeholders such as `{{Decisions}}` or `{{Tasks}}`, and add sections of your own
- **AI is optional**: Scribe uses the AI your administrator has chosen: the one of your Nextcloud or an own server. Without one, you fill in the sections yourself
- **Checked at a glance**: Below each decision, task and open point stands who said what about it. Lines that do not seem to fit are marked. Where only one correction is possible, one click puts it in. Not every mistake is found, so please read every line
- **Deadlines as dates**: "By tomorrow" becomes the actual day
- **You decide**: No document is created before you have checked the draft

Three example templates are included, in English and German.

### ✍️ Words Spelled Right

![Correcting a word](docs/images/correct-word.png)

- **Correct once**: Select a wrong word, enter the right one, and Scribe replaces it everywhere
- **Remembered**: New recordings use the right spelling of names and terms from the start. An own speech server or service for the more accurate text gets these words as well
- **For everyone**: Administrators can add names and technical terms for the whole organization

### ✨ Dictations Tidied Up (optional)

![Checking a tidied dictation](docs/images/tidy.png)

- **From spoken to written**: The AI divides a finished dictation into paragraphs, with headings, lists, tasks to tick off or a table where they fit, and leaves out filler words and slips
- **You see it first**: Numbers that do not fit what you said are marked, and what may be missing stands above the text. Not every mistake is found, so please read it
- **Your dictation stays**: The result becomes a file of its own, and you can go on dictating in the original

### 🎯 More Accurate Text Afterwards (optional)

- **Second pass**: After a recording, the speech service set up by your administrator listens again and writes a better text with punctuation. Not for live recordings of users who chose "Only on this device"
- **Speaker recognition**: The service can tell voices apart, if it offers that. It sometimes takes two people for one or misses a quick change. Clicking whoever is speaking during the recording is more certain
- **Existing recordings**: Turn audio and video files into transcripts, from your device or from Files
- **Nothing gets lost**: If you edited the live text, the better version becomes a second file

See [docs/speech-server.md](docs/speech-server.md) for a tested setup.

### ⚙️ Settings

![Administration settings](docs/images/admin-settings.png)
![Choosing the AI for texts](docs/images/admin-ai.png)
![Templates and words](docs/images/admin-templates.png)
![Personal settings](docs/images/personal-settings.png)

See [docs/SETTINGS_GUIDE.md](docs/SETTINGS_GUIDE.md) for every option and all placeholders.

---

## 🔐 Privacy

| What | Where it goes |
|---|---|
| Sound while recording | Stays in the browser, or goes to your own WhisperLiveKit server if you set one up |
| Sound for the more accurate text | To the speech service the administrator has set up, if any. That can be your own server or a cloud service. For users who chose "Only on this device", only a recording they import themselves. Scribe keeps it only for this and deletes it right afterwards, after 7 days at the latest, and at once if the app is disabled or removed |
| Sound of a call in Talk | Stays in the browser, or goes to the caption app or the WhisperLiveKit server of your organization. Never stored |
| Audio recordings you keep on purpose | Your Nextcloud files |
| Transcripts and minutes | Your Nextcloud files |
| Text for the minutes | To the AI your administrator has chosen, only if you click "Draft with AI". That can be the one of your Nextcloud, an own server or a cloud service. Scribe deletes request and answer right afterwards, after about a day at the latest |
| A dictation you want tidied up | To the same AI, only if you ask for it |
| Text of a finished transcript, if you let the AI look through it | To the same AI, once each time you press the button |
| Text of a call or a meeting for suggestions | To the same AI, only if you switch the suggestions on. They then stay on for later calls or meetings, until you switch them off. During a recording a sign shows that the AI is reading along |

- **Consent**: Before meetings and transcripts of calls, Scribe asks whether everyone has agreed, and before reading along whether whoever is speaking has: in a hall nobody can ask everyone, and nothing is saved there by itself. Administrators can turn this off
- **No telemetry**: Scribe sends nothing to its authors
- **Downloads**: Chrome loads its language pack from Google, once for each computer and language. Firefox loads its speech recognition from Mozilla (model-hub.mozilla.org), after asking. Until it is there, Firefox also looks at Mozilla whether it exists when you begin a recording, or when Scribe looks whether it has arrived. Brave loads its speech recognition for English from Brave, after asking. The Whisper model (80 MB) comes from huggingface.co once, to your server, and browsers get it from there. No sound goes to any of them, it stays on the device
- **The administrator's choice counts**: For the text afterwards and the minutes, any compatible service can be connected. Whether it runs in your organization or in a cloud is up to you, and so is what it keeps: Scribe can only delete its own copies

See [SECURITY.md](SECURITY.md) for details and for reporting vulnerabilities.

---

## 📋 Requirements

- **Nextcloud**: 34–35 with the **Text** app
- **Calls in Talk**: Nextcloud 35 with Talk 25. On Nextcloud 34, everything else works, but the tab in calls does not appear
- **PHP**: 8.1 or higher
- **HTTPS**: Browsers only allow the microphone on secure pages
- **Background jobs** by [cron](https://docs.nextcloud.com/server/latest/admin_manual/configuration_server/background_jobs_configuration.html), as Nextcloud recommends. Without them, the more accurate text and the drafts of the AI come late or not at all, and nothing is cleaned up
- **Browser**:

| Browser | Live text |
|---|---|
| Chrome, on a computer | Built into the browser, appears while you speak. The sound of a tab needs Whisper or your own server |
| Firefox, on a computer | From version 160 on, built into the browser and only on this device. Firefox asks once whether it may load it: about 785 MB, for English 140 MB. In languages other than English, it is often better than Whisper. Until it is there, in the long-term version (ESR) and in older ones: Whisper, a few seconds later. Firefox cannot record the sound of a tab |
| Brave, on a computer | For English built into the browser and only on this device. Brave asks once whether it may load it: up to 700 MB. Not in private windows. For all other languages, and until it is there: Whisper, a few seconds later |
| Safari | Not supported |

**Optional:**
- An AI to draft minutes and tidy up dictations: a provider for Nextcloud, for example [OpenAI and LocalAI integration](https://apps.nextcloud.com/apps/integration_openai), or a server with the OpenAI interface
- A speech server with the OpenAI interface for more accurate text and speaker recognition
- A [WhisperLiveKit](https://github.com/QuentinFuxa/WhisperLiveKit) server for live text on slow computers

---

## 📦 Installation

### From App Store
1. Navigate to **Apps** in your Nextcloud
2. Search for "Scribe", or look at it in the [Nextcloud app store](https://apps.nextcloud.com/apps/scribe) first
3. Click **Download and enable**
4. Recordings with the microphone work right away in Chrome on a computer, and in Firefox from version 160 on after a larger download. For the sound of a tab, for Brave and other browsers except Safari, and so that nobody has to wait for that download, open **Administration settings → Scribe** and load the Whisper model

### Manual Installation
```bash
cd /path/to/nextcloud/apps
git clone https://github.com/LexioJ/scribe.git
cd scribe
make npm      # Install Node.js dependencies
make build    # Build the frontend
php occ app:enable scribe
```

---

## 💡 Good to Know

- **Speech recognition makes mistakes**, especially with names, dialect and several people talking at once. Whisper in the browser also leaves out words now and then. Check a transcript before you rely on it
- **AI can misread things.** Sometimes it misunderstands what was said, or background noise, small models more often than large ones. That is why a person checks every draft, with the quotes from the conversation beside it
- **Without a speech server, Scribe does not recognize voices.** You click the person who is speaking, or press the number key

---

## 🛠️ Development

```bash
make npm        # Install dependencies
make dev        # Rebuild on every change
make build      # Production build
make test       # JavaScript and PHP tests
make appstore   # Package for the app store
```

- **Backend**: PHP with the Nextcloud App Framework (`lib/`)
- **Frontend**: Vue 3 with `@nextcloud/vue`, built with Vite (`src/`)
- **Speech recognition in the browser**: Web Speech API (on-device) and Whisper through [Transformers.js](https://github.com/huggingface/transformers.js)

---

## 🤖 Developed with AI

Scribe was developed and tested with the help of AI (Claude Code), but not by AI alone. A person decides what Scribe does and how it works, tries it out, and is responsible for every release. If something does not work as it should, please [open an issue](https://github.com/LexioJ/scribe/issues).

---

## 🤝 Contributing

Contributions are welcome! Please:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes and run `make test`
4. Open a Pull Request

Two things are fixed: live transcription stays free of cloud services, and Scribe stores no statistics about people.

You may use AI for your contribution. Please say so in the pull request, as the [AI Contribution Policy of Nextcloud](https://github.com/nextcloud/.github/blob/master/AI_POLICY.md) asks for, and test your change yourself.

## 💬 Support

- **Issues**: [GitHub Issues](https://github.com/LexioJ/scribe/issues)
- **Code**: on [GitHub](https://github.com/LexioJ/scribe) and, the same, on [Codeberg](https://codeberg.org/LexioJ/scribe). Issues, pull requests and security reports only on GitHub, please
- **Changelog**: [CHANGELOG.md](CHANGELOG.md)

## 📄 License

This project is licensed under the **GNU Affero General Public License v3.0 or later** (AGPL-3.0-or-later). See [LICENSE](LICENSE).
