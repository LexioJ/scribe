<p align="center"><img src="docs/images/logo.svg" width="120" alt="Scribe logo"></p>

# Scribe - Meeting Transcripts and Minutes for Nextcloud

🎙️ **Speak, read along, share the minutes** - Scribe turns meetings, dictations and lectures into text, right inside your Nextcloud

[![Version](https://img.shields.io/badge/version-1.2.0-blue)](https://github.com/LexioJ/scribe/releases)
[![License](https://img.shields.io/badge/license-AGPL--3.0-green)](LICENSE)
[![Nextcloud](https://img.shields.io/badge/Nextcloud-34%20%7C%2035-blue)](https://nextcloud.com)

**Be part of the conversation instead of busy taking notes.** Scribe writes along while you talk and shows who said what. When the meeting is over, the minutes are nearly done: decisions, tasks and deadlines, drafted in your own Word design, with the quotes to check them at a glance. And privacy comes first: the live text is created right in your browser or on your own server, not in somebody else's cloud.

![Transcript with timeline](docs/images/transcript.png)

---

## ✨ Why Scribe?

### **For End Users**
- 🎯 **One question to start** - Meeting, dictation or reading along? Scribe takes care of the rest
- 📝 **Live text you can edit** - The transcript is a normal Nextcloud Text document, even while you record
- 👥 **Names instead of "Speaker 1"** - Pick people from your contacts or type any name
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
- **Read along**: Large text for lectures and for people who are hard of hearing. It tells whether nobody speaks or the text is only late. Only what you keep is saved

Record the microphone, a browser tab, a video call, or both together. You can keep the audio, too, or record audio only. Pause whenever you like. A small meter shows whether the microphone hears you well.

**Already have a recording?** Turn an audio or video file into a transcript with names and minutes, from your device or from Files. This needs a speech service, see [More Accurate Text Afterwards](#-more-accurate-text-afterwards-optional)

![Recording a meeting](docs/images/recording.png)

![Reading along](docs/images/captions.png)

### 👥 Who Speaks When

- **Timeline**: One row per person. Click it to read what was said there. It is open right away for calls in Talk
- **Naming**: Click a person and choose someone from your contacts, with avatar, or enter any name
- **Joining**: If two voices turn out to be the same person, give them the same name
- **Correcting**: A sentence stands under the wrong name? Click the name in the text and choose the right person: only here, from a certain sentence on, or for the whole voice
- **Speaking times**: Off by default, because they can count as monitoring of employees. Administrators can allow them

### 📤 Share and Tidy Up

- **Sharing**: Let colleagues or a group read a transcript or its minutes with one click on their name, for reading only. Links and other options are in Files
- **Deleting**: Right in the list of transcripts, after a question

### 📞 Calls in Nextcloud Talk

![Overview of a call in Talk](docs/images/talk.png)

- **A tab next to the chat**: Moderators let Scribe write along with one click. The name above every sentence comes from Talk
- **Shared right away**: Everyone in the conversation reads along and can correct the text
- **Decisions, tasks, open questions and notes at a glance**: Write them down with one click, tasks with a person and a date if you like, or let the AI suggest some, with who and by when, and correct what it got wrong. After the call you go through what is still open. They go into the chat one by one or all together, also for the [Call Summary Bot](https://github.com/nextcloud/call_summary_bot)
- **Work on it together**: Let the moderators or everyone review, correct and post them. You see who is writing down what, and Scribe says if it stands there already
- **All meetings of a conversation in one place**: The tab lists every transcript with its minutes, named after the appointment in the calendar. Minutes go into the chat with one click
- **No recording**: The sound of a call is not stored anywhere

Works without any setup in the browser of the moderator (Talk 25, Nextcloud 35). For the best result, set up the captions of Talk: [docs/talk-backend.md](docs/talk-backend.md).

### 📄 Minutes from Your Word Template

![Checking the draft of the minutes](docs/images/minutes.png)

- **Your design**: Upload any number of `.docx` templates with placeholders such as `{{Decisions}}` or `{{Tasks}}`, and add sections of your own
- **AI is optional**: Scribe uses the AI set up in your Nextcloud. Without one, you fill in the sections yourself
- **Checked at a glance**: Below each decision, task and open point stands who said what about it. Lines that do not seem to fit are marked, and can be corrected with one click. Not every mistake is found, so please read every line
- **Deadlines as dates**: "By tomorrow" becomes the actual day
- **You decide**: No document is created before you have checked the draft

Three example templates are included, in English and German.

### ✍️ Words Spelled Right

![Correcting a word](docs/images/correct-word.png)

- **Correct once**: Select a wrong word, enter the right one, and Scribe replaces it everywhere
- **Remembered**: New recordings use the right spelling of names and terms from the start
- **For everyone**: Administrators can add names and technical terms for the whole organization

### 🎯 More Accurate Text Afterwards (optional)

- **Second pass**: After a recording, the speech service set up by your administrator listens again and writes a better text with punctuation. Not for live recordings of users who chose "Only on this device"
- **Speaker recognition**: The server can tell voices apart
- **Existing recordings**: Turn audio and video files into transcripts, from your device or from Files
- **Nothing gets lost**: If you edited the live text, the better version becomes a second file

See [docs/speech-server.md](docs/speech-server.md) for a tested setup.

### ⚙️ Settings

![Administration settings](docs/images/admin-settings.png)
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
| Text for the minutes | To the AI set up in your Nextcloud, only if you click "Draft with AI" |
| Text of a call for suggestions | To the same AI, only if you switch the suggestions on |

- **Consent**: Before meetings, reading along and transcripts of calls, Scribe asks whether everyone has agreed. Administrators can turn this off
- **No telemetry**: Scribe sends nothing to its authors
- **One download**: The Whisper model (80 MB) comes from huggingface.co once, to your server. Browsers get it from there
- **The administrator's choice counts**: For the text afterwards and the minutes, any compatible service can be connected. Whether it runs in your organization or in a cloud is up to you

See [SECURITY.md](SECURITY.md) for details and for reporting vulnerabilities.

---

## 📋 Requirements

- **Nextcloud**: 34–35 with the **Text** app
- **Calls in Talk**: Nextcloud 35 with Talk 25. On Nextcloud 34, everything else works, but the tab in calls does not appear
- **PHP**: 8.1 or higher
- **HTTPS**: Browsers only allow the microphone on secure pages
- **Browser**:

| Browser | Live text |
|---|---|
| Chrome, on a computer | Built into the browser, appears while you speak |
| Firefox | Whisper in the browser, appears a few seconds later |
| Safari | Not supported |

**Optional:**
- An AI provider for Nextcloud, for example [OpenAI and LocalAI integration](https://apps.nextcloud.com/apps/integration_openai), to draft minutes
- A speech server with the OpenAI interface for more accurate text and speaker recognition
- A [WhisperLiveKit](https://github.com/QuentinFuxa/WhisperLiveKit) server for live text on slow computers

---

## 📦 Installation

### From App Store
1. Navigate to **Apps** in your Nextcloud
2. Search for "Scribe"
3. Click **Download and enable**
4. Open **Administration settings → Scribe** and load the Whisper model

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

- **Speech recognition makes mistakes**, especially with names, dialect and several people talking at once. Check a transcript before you rely on it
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
- **Changelog**: [CHANGELOG.md](CHANGELOG.md)

## 📄 License

This project is licensed under the **GNU Affero General Public License v3.0 or later** (AGPL-3.0-or-later). See [LICENSE](LICENSE).
