<p align="center"><img src="docs/images/logo.svg" width="120" alt="Scribe logo"></p>

# Scribe - Meeting Transcripts and Minutes for Nextcloud

🎙️ **Speak, read along, share the minutes** - Scribe turns meetings, dictations and lectures into text, right inside your Nextcloud

[![Version](https://img.shields.io/github/v/release/LexioJ/scribe?label=version&color=blue)](https://github.com/LexioJ/scribe/releases)
[![License](https://img.shields.io/badge/license-AGPL--3.0-green)](LICENSE)
[![Nextcloud](https://img.shields.io/badge/Nextcloud-34%20%7C%2035-blue)](https://nextcloud.com)

**Be part of the conversation instead of busy taking notes.** Scribe writes along while you talk and shows who said what. When the meeting is over, the minutes are nearly done: decisions, tasks and deadlines, drafted in your own Word design, with the quotes to check them at a glance. And privacy comes first: the live text is created right in your browser or on your own server, not in somebody else's cloud.

![A short film: during a meeting, the pen of the Scribe logo writes down what four people say, begins a new topic, and writes a decision and tasks beside the text. Afterwards the finished transcript shows who spoke when, plays the recording while the text follows, and goes to a topic with one click.](docs/images/scribe-in-action.gif)

---

## ✨ Why Scribe?

### **For End Users**
- 🎯 **One question to start** - Meeting, dictation or reading along? Scribe takes care of the rest
- 📝 **Live text you can edit** - The transcript is a normal Nextcloud Text document, even while you record
- 👥 **Names instead of "Speaker 1"** - Pick people from your contacts or type any name
- ✅ **Decisions and tasks beside the text** - Written down with one click while you talk
- 🎧 **Listen, search, go on** - Hear again what was said while the text follows, find a word, and open transcripts of other programs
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

Record the microphone, a browser tab, a video call, or both together. In Chrome, the sound of a tab becomes text while people speak, and nobody has to set up anything; [what other browsers can do](#-requirements). You can keep the audio, too, except when reading along, or record audio only. Pause whenever you like. A small meter shows whether the microphone hears you well.

**The meeting is in an app, not in the browser?** Google Chrome on macOS (14.2 or newer) and Windows can share the sound of the whole computer: choose "Browser tab or video call", then "Entire Screen" in Chrome's dialog, and turn on "Share with system audio", which is off at first. Scribe then hears everything the computer plays, also other programs. macOS may ask for a permission. [What we have tried](#-requirements)

![Reading along](docs/images/captions.png)

### 🎧 Listen, Search, Topics

- **Listen while you read**: If you have kept the sound, a player stands above the transcript, also weeks later. Click the timeline or a time in the text to go there. What you hear is highlighted, and the text follows. If you scroll, write or mark something, it waits for you
- **Listen while you write**: Ctrl and `.` plays and stops, Ctrl and `,` goes back 5 seconds, on a Mac as well with ctrl. Your cursor stays in the text. The media keys of your keyboard or headphones work too
- **Search in the text**: Every place where a word was said is marked, with who said it and when. Enter leads to the next one, and the sound goes there with you. "Muller" finds "Müller" as well
- **Only for you**: Whoever may read your transcript does not get the sound. Nothing plays by itself
- **Topics**: Press one key when a new topic begins. Or add topics afterwards, exactly before the word you have chosen in the text, also without a mouse: Esc leads out of the text, then press the same key. The timeline shows when each one began and how long it took, and a click leads there. Click its heading in the text, or the topic in the timeline, to rename or remove it, or to move it up and down, sentence by sentence. The more accurate text keeps them
- **Topics from your agenda**: If the transcript has an agenda, its next item stands in the new topic already, with a list of all others to choose from
- **Topics in calls in Talk**: The same key, and every item the Agenda Bot begins becomes a topic by itself. Moderators finish an item with a tick, or choose another one from the list

![A finished transcript with the player, topics in the timeline, and the section that is heard](docs/images/listen.png)

![A new topic in a transcript with an agenda: the next item stands in the field already, and the list below it shows all others](docs/images/new-topic.png)

### 📥 Go On with What You Already Have

**A transcript from another program?** Open its file on the start page, or drop it there: SRT or VTT, for example from Buzz, Teams, Zoom or MacWhisper. It becomes a transcript like any other: give the voices their names, see who spoke when, write the minutes. You can put the recording beside it. Before anything is saved, Scribe shows whom it has found in the file. A TXT file becomes a text without names, because it has no times. This needs no speech service: your browser reads the file. [What we have not tried yet](docs/SETTINGS_GUIDE.md#transcripts-from-other-programs-and-older-recordings)

**An audio or video file?** Scribe turns it into a transcript with names and minutes, from your device or from Files. This needs a speech service, see "More Accurate Text Afterwards" below

### 👥 Who Speaks When

![Voices without a name, each with "That's me"](docs/images/names.png)

- **Timeline**: One row per person. Click it to read what was said there. It is open right away if several voices have no name yet, and for calls in Talk
- **Naming**: "That's me" takes one click, also during the recording. For everybody else click the person and choose someone from your contacts, with avatar, or enter any name. If you have kept the sound, "Listen" plays the voice first
- **Spoken to by name**: In "Anna, could you …" a click on the name shows who that is, if she takes part and has an account. From there you get to her tasks, and to Talk and her profile, as far as she and your Nextcloud allow it. She is not notified
- **Tasks with a person**: Whoever has a task stands there with their picture, if they take part and have an account. If two people have the same name, Scribe asks which one is meant
- **Joining**: If two voices turn out to be the same person, give them the same name
- **Correcting**: A sentence stands under the wrong name? Click the name in the text and choose the right person: only here, from a certain sentence on, or for the whole voice
- **Speaking times**: Off by default, because they can count as monitoring of employees. Administrators can allow them

### ✅ Decisions, Tasks, Questions and Notes

![A meeting while it is recorded: people, text, and the overview](docs/images/recording.png)

- **Beside the text**: Write down with one click what counts. Scribe proposes the latest sentence that sounds like it, for a task also who does it and by when. If it does not know who is speaking, it proposes nobody
- **Suggested by the AI, if you like**: Only after you have switched it on, which also counts for later recordings, and only what you accept gets into the transcript. A sign shows that the AI is reading along
- **Nothing written down? Look through the text afterwards**: The AI reads a finished transcript once, also an old one or that of a call, and suggests decisions, tasks, open questions and notes. This takes some minutes, and you can go on with something else in Scribe. [Which AI models are good enough](docs/SETTINGS_GUIDE.md#which-model)
- **Changed your mind later in the meeting?** If the suggestions are switched on, an entry says so when something else was settled afterwards, with what was said. You decide whether to change it
- **Without the mouse**: One key each for a decision, a task, an open question, a note and a new topic, more for the people and the pause. Press `?` to see them. Whoever has switched keyboard shortcuts off in Nextcloud has none here either
- **Afterwards as well**: The overview stands beside every finished transcript with names. A click on the time shows what was said
- **Into the minutes**: Word for word. Or copy the overview into an e-mail or the chat of another program
- **For every meeting**: On site, or a video call. In calls in Talk it stands next to the chat, see below

![The AI has looked through a finished transcript: suggestions on the right, and the sentence that was said about one of them in yellow](docs/images/look-through.png)

### 📄 Minutes from Your Word Template

![Checking the draft of the minutes](docs/images/minutes.png)

- **Your design**: Upload any number of `.docx` templates with placeholders such as `{{Decisions}}` or `{{Tasks}}`, and add sections of your own
- **AI is optional**: Scribe uses the AI your administrator has chosen: the one of your Nextcloud or an own server. Without one, you fill in the sections yourself
- **Checked at a glance**: Below each decision, task and open point stands who said what about it. Lines that do not seem to fit are marked. Where only one correction is possible, one click puts it in. Not every mistake is found, so please read every line
- **Deadlines as dates**: "By tomorrow" becomes the actual day
- **You decide**: No document is created before you have checked the draft

Three example templates are included, in English and German.

### 📞 Calls in Nextcloud Talk

![A call in Talk with four people. In the tab of Scribe beside it: the present item of the agenda with its time, a tick to finish it, a decision, two tasks and an open question](docs/images/talk.png)

- **A tab next to the chat**: Moderators let Scribe write along with one click. The name above every sentence comes from Talk
- **Shared right away**: Everyone in the conversation reads along and can correct the text
- **Decisions, tasks, open questions and notes at a glance**: Write them down with one click, tasks with a person and a date if you like, or let the AI suggest some, with who and by when, and correct what it got wrong. After the call you go through what is still open. They go into the chat one by one or all together, also for the [Call Summary Bot](https://github.com/nextcloud/call_summary_bot)
- **The agenda at the top**: If the [Agenda Bot](https://apps.nextcloud.com/apps/agenda_bot) is switched on in the conversation, its agenda stands above the transcript, with the time at which each item began, and the tab says where the meeting is and how its time stands: "2 of 4: Hiring · 6 of 10 min". A click on it shows the whole agenda. Moderators finish an item there with one click, or choose another one from a list

  <img src="docs/images/talk-agenda.png" width="346" alt="The list of all agenda items is open in the tab: one is done, the second one is going on. Below it, the same item stands in the text as a topic">

- **Work on it together**: Let the moderators or everyone review, correct and post them. You see who is writing down what, and Scribe says if it stands there already
- **All meetings of a conversation in one place**: The tab lists every transcript with its minutes, named after the appointment in the calendar. Minutes go into the chat with one click
- **No recording**: The sound of a call is not stored anywhere

Short calls work without any setup, in the browser of the moderator (Talk 25, Nextcloud 35). For longer ones and the best result, set up the captions of Talk: [docs/talk-backend.md](docs/talk-backend.md).

### ✍️ Words Spelled Right

![Correcting a word](docs/images/correct-word.png)

- **Correct once**: Select a wrong word, enter the right one, and Scribe replaces it everywhere
- **Remembered**: Tick "Remember for the future", and new recordings use the right spelling of names and terms from the start. An own speech server or service for the more accurate text gets these words as well
- **For everyone**: Administrators can add names and technical terms for the whole organization

### ✨ Dictations Tidied Up (optional)

![Checking a tidied dictation](docs/images/tidy.png)

- **From spoken to written**: The AI divides a finished dictation into paragraphs, with headings, lists, tasks to tick off or a table where they fit, and leaves out filler words and slips
- **You see it first**: Numbers that do not fit what you said are marked, and what may be missing stands above the text. You read it before it becomes a file
- **Your dictation stays**: The result becomes a file of its own, and you can go on dictating in the original

### 🎯 More Accurate Text Afterwards (optional)

- **Second pass**: After a recording, the speech service set up by your administrator listens again and writes a better text with punctuation. Not for live recordings of users who chose "Only on this device"
- **Speaker recognition**: The service can tell voices apart, if it offers that. You can correct a name in the text afterwards, for example if it took two people for one or missed a quick change. Clicking whoever is speaking during the recording is more certain
- **Existing recordings**: Turn audio and video files into transcripts, from your device or from Files
- **Nothing gets lost**: If you edited the live text, the better version becomes a second file. Headings you put between the sections stay in their place

See [docs/speech-server.md](docs/speech-server.md) for a tested setup.

### 📤 Share and Delete

- **Sharing**: Let colleagues or a group read a transcript or its minutes with one click on their name, for reading only. If Scribe finds nobody, it says what may help. Links for people without an account and other options are in Files
- **Deleting**: Right in the list of transcripts, after a question. If there is a sound recording, you choose whether it goes as well
- **Text and sound stay together**: A new title is that of the sound recording as well. Scribe remembers which files belong together, wherever you move them

### 🪟 Like a Program of Its Own

Install Scribe from the address bar of Chrome or Edge, and it opens in a window of its own:

- **From the icon**: A right click leads to "New meeting" or "New dictation". Nothing is recorded before you press the button
- **At a glance**: The title of the window says how long the recording has been running, and a dot stands at the icon
- **Open with Scribe**: Subtitles (SRT, VTT), and sound recordings if a speech service is set up, open with Scribe from the files of your computer, ready for importing
- **More room**: The bar of Nextcloud is gone there. A link above the transcripts opens Nextcloud beside it, with search, notifications and your account
- **Awake**: The screen stays on while Scribe records and as long as you can see it, also in a normal tab

Firefox opens an own window on Windows only, without the entries at the icon. For administrators: [Scribe in a window of its own](docs/SETTINGS_GUIDE.md#scribe-in-a-window-of-its-own).

### 📶 Without a Connection

- **Nothing gets lost**: Until a recording is stored, it also lies on your device. If the connection breaks off, the browser crashes or you close the page, Scribe stores the rest the next time you open it with a connection
- **Encrypted**: Scribe opens it only for you, and deletes it as soon as everything is stored, otherwise after 30 days at the earliest, when somebody opens Scribe in this browser. While the server does not answer, your own recordings stay. Reading along keeps nothing
- **Opens without a connection**: Once you have recorded something in a browser, or installed Scribe as an app, it also opens without one. Record, read the text, and find it as a transcript as soon as you are connected again. Calls, AI, sharing and your older transcripts need a connection
- **Signed out in the middle**: The recording goes on. Sign in again in another tab (Chrome, Edge and Brave)
- **Good to know**: Stay signed in until everything is stored, because some browsers, for example Edge and Firefox, delete what waits when you sign out. On a shared computer, sign out when you are done instead of only closing the window: until then, others can open the page there with your name and read what waits. Administrators can switch it off. [All details](docs/SETTINGS_GUIDE.md#without-a-connection)
- **Not in calls in Talk**: There, nothing is kept on your device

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
| Sound for the more accurate text | To the speech service the administrator has set up, if any. That can be your own server or a cloud service. For users who chose "Only on this device", only a recording they import themselves, or one they made before that choice if there would be no text at all without it. Scribe keeps it only for this and deletes it right afterwards, after 7 days at the latest, and at once if the app is disabled or removed |
| Sound of a call in Talk | Stays in the browser, or goes to the caption app or the WhisperLiveKit server of your organization. Never stored |
| Audio recordings you keep on purpose | Your Nextcloud files |
| What is not stored on the server yet | On your device, encrypted, until it is stored. Administrators can switch that off. Not for reading along and calls in Talk |
| Transcripts and minutes | Your Nextcloud files |
| Text for the minutes | To the AI your administrator has chosen, only if you click "Draft with AI". That can be the one of your Nextcloud, an own server or a cloud service. Scribe deletes request and answer right afterwards, after about a day at the latest |
| A dictation you want tidied up | To the same AI, only if you ask for it |
| Text of a finished transcript, if you let the AI look through it | To the same AI, once each time you press the button |
| Text of a call or a meeting for suggestions | To the same AI, only if you switch the suggestions on. They then stay on for later calls or meetings, until you switch them off. During a recording a sign shows that the AI is reading along |

- **Consent**: Before meetings and transcripts of calls, Scribe asks whether everyone has agreed, and before reading along whether whoever is speaking has: in a hall nobody can ask everyone, and nothing is saved there by itself. Administrators can turn this off
- **No telemetry**: Scribe sends nothing to its authors
- **Downloads**: Chrome loads its language pack from Google, once for each computer and language. Firefox loads its speech recognition from Mozilla (model-hub.mozilla.org), after asking. Until it is there, Firefox also looks at Mozilla whether it exists when you begin a recording, or when Scribe looks whether it has arrived. Brave loads its speech recognition for English from Brave, after asking. The Whisper model (80 MB) and the more accurate one for strong computers (376 MB) come from huggingface.co once, to your server, and only if an administrator loads them. Browsers get them from there. No sound goes to any of them, it stays on the device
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

| Browser, on a computer | Your microphone | A tab or a video call | What is loaded once |
|---|---|---|---|
| Chrome | Text while you speak | Text while people speak | 100 to 150 MB for each language, by itself |
| Firefox from version 160 on | Text while you speak. In languages other than English, often better than Whisper | Not possible | About 785 MB, for English 140 MB. Firefox asks first |
| Brave | English: text while you speak, not in private windows. All other languages: Whisper | Whisper | For English up to 700 MB. Brave asks first |
| Edge | Whisper | Whisper | The Whisper model, 80 MB from your Nextcloud |
| Firefox ESR and older ones | Whisper | Not possible | The same |
| Safari | Not supported | Not supported | |

**Full stops and capitals** make the live text in Chrome easier to read, from version 151 on, in German and English. In our measurement with artificial voices, about half of the sentences ended where they should, and questions have no question mark. Calls in Talk do not use it yet.

**Whisper** also runs in the browser. Its text comes a few seconds later, it makes more mistakes, and an administrator has to load it first. Until Firefox or Brave have loaded their own, they use Whisper as well.

**Fewer mistakes, if you have a strong computer**: In the personal settings you can choose a much more accurate recognition for German and English. It also works for the sound of a tab, and in calls without the captions of Talk.

- **It fits your computer**: Scribe tries it first and only offers it if it is fast enough. If the computer gets too busy, the simpler recognition goes on by itself
- **What it needs**: a good graphics card, Chrome, Edge or Brave from version 137 on, and an administrator who has loaded it. Your browser then loads 376 MB once from your Nextcloud
- **Good to know**: the text comes a few seconds later. We have measured it on a Mac with an M1 Pro, with artificial voices in Chrome

**The sound of the whole computer**, for a meeting in an app: tried in Chrome on macOS, with a video in another browser. Not yet tried on Windows or with apps such as Teams.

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
4. Recordings work right away in Chrome on a computer, also of a tab or a video call, and with the microphone in Firefox from version 160 on after a larger download. For Brave and other browsers except Safari, and so that nobody has to wait for that download, open **Administration settings → Scribe** and load the Whisper model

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

- **Your microphone on a Mac**: Set the microphone mode to "Standard" and not to "Voice Isolation": it is in the menu bar while you record. Such filters are made for calls and can cost words. On Windows, the same goes for "Voice focus" in the Studio Effects, if your computer has them
- **Speech recognition makes mistakes**, especially with names, dialect and several people talking at once. Whisper in the browser also leaves out words now and then. Check a transcript before you rely on it
- **AI can misread things.** Sometimes it misunderstands what was said, or background noise, small models more often than large ones. That is why a person reads every draft and every tidied dictation before it is used. What does not fit what was said is marked, but not every mistake is found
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
- **Speech recognition in the browser**: Web Speech API (on-device) and Whisper through [Transformers.js](https://github.com/huggingface/transformers.js), and as a choice [Cohere Transcribe 2.0 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano) (Apache License 2.0)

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
