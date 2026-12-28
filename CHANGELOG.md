# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - Unreleased

First public release, after a year of development. This list contains everything Scribe can do. How it came about stands below.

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

### [1.1.0] - 2026-12-25
- Minutes from Word templates, drafted by the AI set up in Nextcloud and checked by the user
- More accurate text after the recording, with voices told apart
- Existing recordings can be turned into transcripts
- Timeline of who spoke when, people chosen from the contacts
- Texts can use another name than Nextcloud

### [1.0.0] - 2026-01-11
- First working version: recording from the microphone or a browser tab, live text from a WhisperLiveKit server, speakers, transcripts in Nextcloud Text

Milestones between 1.0.0 and 1.1.0:

- **December 2026**: One simple question at the start, "What would you like to record?", replaces the technical settings. Support for cloud services in live transcription is removed for good, for the sake of privacy. German translation
- **August 2026**: Clearly better live text, because the recognized sections overlap, so fewer words get lost in between. Large, continuous captions
- **July 2026**: Speech recognition built into the browser, on the device. Recognition in the browser rebuilt to run reliably. Automated tests are introduced
- **February 2026**: Whisper runs in the browser, so Scribe works without a speech server
- **January 2026**: People as avatars that can be chosen with a click or a number key while they speak

Development began on 2025-12-30.
