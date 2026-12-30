# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.3.0] - 2026-12-30

The first version in the Nextcloud app store. Scribe turns meetings, dictations and lectures into text, right inside your Nextcloud: for everybody who wants to be part of a conversation instead of busy taking notes. Speech is recognized live in the browser or on your own server, not in a cloud. Here stands what is new since 1.2.0, which was not in the app store. Everything else Scribe can do is in the [full changelog](https://github.com/LexioJ/scribe/blob/main/CHANGELOG.md), under 1.2.0.

**If you already use 1.2.0:** Update when nobody is recording. A recording that runs during this update keeps its live text, but gets no more accurate one.

### Added
- **Decisions, tasks, open questions and notes beside the text of every meeting**, not only in calls in Talk, and beside finished transcripts with names. One click writes down what was just said, a task with person and date. All of it goes into the minutes
- **Suggestions of the AI in every meeting**, if you switch them on. Only what you accept gets into the transcript, and a sign shows that the AI is reading along
- **Tidy up a dictation**: the AI makes paragraphs, headings, lists and tasks of it. You see the result first, with hints where a number differs or something may be missing. AI can misread something, so please read the text. Your dictation stays as it is
- **A whole meeting without the mouse**: one key each for a decision, a task, an open question and a note, `+` and `-` for the people. `?` shows all of them. They are off if you have switched off keyboard shortcuts in Nextcloud. If a hand trembles and presses the space bar, `+` or `-` twice, it counts once. The keys 1 to 9 do nothing any more while a server tells the voices apart: one press gave everything to one person
- **"That's me"**: one click gives a voice your name, during the recording and after it
- **Meetings in an app**: Chrome on macOS and Windows can share the sound of the whole computer, and the start page says how. Tried on macOS with a video, not on Windows and not with apps such as Teams
- **For administrators: AI for texts**. Choose which AI writes drafts and suggestions: the one of Nextcloud (as before), your own server with the OpenAI interface, or none

### Changed
- **The first recording with the microphone works right away** in Chrome on a computer, without any preparation on the server. Chrome loads a language pack once, 100 to 150 MB. If that takes long, nothing is recorded until you press "Start recording" once more
- **Firefox**, from version 160 on: Scribe says that Firefox asks before it loads its own speech recognition, how large that is, and which one recordings use until then
- **Brave**: Scribe says what this browser can do. Text appears while people speak only for English, after a download of up to 700 MB, and Brave may ask you first. Other languages are recognized with Whisper, a few seconds later
- **Scribe says what is wrong and what helps**: if the microphone is not allowed, missing or used by another program, if it goes away during a recording, or if the sound of a tab cannot be recognized yet
- **Drafts of minutes**: they are in the language of the conversation (German or English), your corrections stay when you change the overview, and more dates, times and amounts that do not fit are marked. Not every mistake is found, so please read every line
- **Writing something down**: "Decision", "Task" and "Open question" only propose what sounds like one, and Scribe waits for the end of a sentence. A dismissed suggestion can be brought back
- **The form of a task**: Tab leads from the text to the person, to the date and to "Save". The list of people opens by itself, you type a name right in the field, and Enter saves from every field. A date with a year that is not complete is not saved
- **Long speeches** without a break are divided into pieces that are easy to read, each with its time. After a long recording, Scribe says that the more accurate text can take half an hour or longer
- **The title of a recording has the time** at which it began, rounded down to a quarter of an hour, instead of a number such as "(2)". The exact time stands below the title as before
- **Calls in Talk**: whoever comes back into the same call goes on with the transcript with one click
- **Personal settings in plain words**: much less text, whether anything is left to load and how large it is, where your transcripts are, and when your voice goes to a server
- **Own words** begin with a single field, and Scribe says when it still needs the wrong spelling. What you have entered stays
- **For administrators**: the test of your own server says more precisely what is wrong, the speech recognition of Nextcloud can be tested as well, and the settings say more clearly where sound and texts go

### Fixed
- **Doubled text**: with Whisper in the browser, parts of sentences often stood in the live text twice. That is repaired. Whisper can still leave out words
- **Wrong amounts in the live text**: with Whisper in the browser, a number could be cut off where two pieces of the sound meet, for example "900 Euro" instead of "970 Euro", and small words were lost there. Now Scribe waits until it has heard them whole. Whisper can still mishear numbers, so please check them
- **Text behind the end**: in the more accurate text of a recording, the last sentence could stand there twice, or a sentence nobody had said could follow. Text that lies behind the end of the recording is now left out, but not for files you import. In the last second, made-up words can still stand there
- **No microphone without Talk**: on a Nextcloud without Talk, the microphone could not be used at all. Now it can
- **Lost text**: words could get lost if a transcript could not be opened on Nextcloud 34, if a new title came while somebody was typing, or if an entry in a call was still open. In calls with several people, the first entries of the overview could be missing in the overview, the chat and the minutes. That is repaired
- **A server that does not answer**: if your own server for live text does not answer at all when Scribe connects to it, Scribe goes on with other speech recognition after ten seconds, or says so if only the server may be used. Before, it could take more than a minute until a recording began, and in a call nothing was written meanwhile
- **Own words**: a word remembered with "Correct a word" no longer gets lost if the settings were open in another tab at the same time
- **Read along**: "Finish" asks whether to keep the text. Before, it was gone
- **Wrong names**: entering the people of a meeting without clicking whoever is speaking no longer puts nearly everything under one name, if your speech service tells several voices apart. Clicking until the end is still more certain. What others say in a tab or a video call no longer carries your name
- **Recording while another tab is in front**, for example with a video call: the time stays right, and Scribe no longer says by mistake that it hardly hears anything
- **Without a mouse, and with a screen reader**: after naming a voice you are at the next one without a name, Escape closes "Create minutes", and "Saved" is read aloud in the settings
- **Who does a task**: a name typed directly on "Choose a person" lost its first letters. Now you type right in the field, and it arrives whole
- **Many small things**: numbers such as "48.000" without a space inside, messages that no longer cover "Pause" and "Finish", long titles in the list that can be told apart, tasks without "N.N." in front

## [1.2.0] - 2026-12-27

First public release, on GitHub, after a year of development. This list contains everything Scribe could do then. How it came about stands below.

### Added
- **Three ways to record**: meeting, dictation and reading along in large text, from the microphone, a browser tab or a video call
- **Live transcription without a cloud service**: speech recognition of the browser (on-device), Whisper in the browser, or your own WhisperLiveKit server
- **Transcripts as Nextcloud Text documents**: can be edited while recording. Date, start and end are included
- **People**: name speakers from your contacts or freely, with avatars and a timeline of who spoke when. A sentence under the wrong name is corrected with a click on that name
- **Share and delete without leaving Scribe**: colleagues or groups can read a transcript or its minutes with one click on their name
- **Calls in Nextcloud Talk**: a tab next to the chat writes along with the names of the people, collects decisions, tasks (who, and by when), open questions and notes, alone or together, with suggestions of the AI if you like, during the call and after it, and lists all transcripts and minutes of a conversation. Recommended with the captions of Talk, see docs/talk-backend.md
- **Minutes from Word templates**: summary, decisions, tasks, open points, notes and your own sections, taken from the overview of a call or drafted by the AI set up in Nextcloud and checked by you. Below each line stands what was said about it, with the context one click away, and what does not fit is marked: another month or person, only a proposal, amounts and days nobody has mentioned. Deadlines like "by tomorrow" become dates, and "next week" says which one it was. Example templates in English and German
- **More accurate text after the recording**: optional, through a speech server or another Nextcloud app, with speaker recognition. Not for live recordings of users who chose "Only on this device"
- **Existing recordings**: turn audio and video files into transcripts
- **Dictations can go on**: more text for a dictation that was finished, also days later
- **Level of the microphone**: shows during a recording whether you are too quiet, good to hear or too loud
- **Own words**: right spelling of names and technical terms, for each user and for the organization. Wrong words can be corrected everywhere in a transcript and remembered
- **For everybody**: works without a mouse, tells screen readers what changes, and fits into small or enlarged windows
- **White-label support**: texts for users can use another name than Nextcloud
- **Languages**: English and German (Du/Sie)

### Tested
- More than 2,200 automated tests run before every package is built
- Tried out on Nextcloud 34 and 35, in Chrome and Firefox, with the finished package
- Calls in Talk with several simulated participants and recorded voices, also with lost connections, slow servers and several people who change the same entry at once
- Drafts of minutes measured with 14 AI models that organizations can run themselves, see [the settings guide](https://github.com/LexioJ/scribe/blob/main/docs/SETTINGS_GUIDE.md)
- Checked with the keyboard alone, with what a screen reader gets to hear, and at 200 % zoom

## Before the first public release

These versions were only used internally and cannot be downloaded.

### [1.1.0] - December 2026
- Minutes from Word templates, drafted by the AI set up in Nextcloud and checked by the user
- More accurate text after the recording, with voices told apart
- Existing recordings can be turned into transcripts
- Timeline of who spoke when, people chosen from the contacts
- Texts can use another name than Nextcloud

### [1.0.0] - December 2025 to December 2026
- First working version: recording from the microphone or a browser tab, live text from a WhisperLiveKit server, speakers, transcripts in Nextcloud Text

Milestones on the way to 1.1.0:

- **December 2026**: One simple question at the start, "What would you like to record?", replaces the technical settings. Support for cloud services in live transcription is removed for good, for the sake of privacy. German translation
- **August 2026**: Clearly better live text, because the recognized sections overlap, so fewer words get lost in between. Large, continuous captions
- **July 2026**: Speech recognition built into the browser, on the device. Recognition in the browser rebuilt to run reliably. Automated tests are introduced
- **February 2026**: Whisper runs in the browser, so Scribe works without a speech server
- **January 2026**: People as avatars that can be chosen with a click or a number key while they speak
