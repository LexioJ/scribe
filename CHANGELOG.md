# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.5.0] - 2027-01-01

With 1.5.0, a transcript becomes something you keep working with: listen to the meeting again while you read, jump straight to the right topic, and find every word again. And Scribe now writes along even where there is no connection.

### Highlights
- **Listen while you read.** If you keep the sound ("Text and audio recording"), a player stands above the transcript, also weeks later. Click the timeline or a time in the text to hear that moment: what you hear is highlighted, and the text follows. Sharing a transcript does not share its sound
- **Divide a long meeting into topics.** Press `P` (`T` in German) or "New topic" when something new begins, or add topics afterwards, exactly at the word where they start. The timeline shows when each one began and how long it took, and a click takes you there
- **Keep recording when the connection breaks off.** Until a recording is stored on the server, it also lies on your device, encrypted, and Scribe stores the rest as soon as it can, even after a crash of the browser. Stay signed in until then, because Edge and Firefox, for example, delete it when you sign out. Calls in Talk and reading along keep nothing on the device
- **Open Scribe without a connection.** Once you have recorded something in a browser, or installed Scribe as an app, it also opens there on the way. Record a meeting or a dictation, read the text, and find it as a transcript when you are connected again. Your settings say whether everything is ready
- **Bring your transcripts from other programs.** Open a subtitle file (SRT or VTT), for example from Teams, Zoom, Buzz or MacWhisper, and it becomes a transcript with timeline and minutes, and with the names that stand in the file. You can put the recording beside it, and no speech service is needed

### Added
- **Topics from your agenda**: if the transcript has an agenda, "New topic" proposes the next item, and the others are one click away. Your own title is just as welcome
- **Topics during calls in Talk**: begin one with a click or the same key as in the app. If the Agenda Bot leads through the meeting, every item it begins becomes a topic by itself
- **Put a topic in the right place**: click its heading in the text, or its title in the timeline, to move it sentence by sentence, earlier or later, or to give it another title
- **Lead the meeting from Scribe**: if the Agenda Bot is switched on, moderators have a tick beside the present item in the tab in Talk. One click finishes it and goes on to the next one, and a list takes you to any other item, also back to one that is done. Everybody sees it in the chat, and the bot needs nothing new. A click on the line itself shows the whole agenda, for everybody who works on the transcript
- **Forgot the suggestions during a call?** Once its transcript is finished, the AI can look through all of it in the tab in Talk as well, and suggest what to write down. It gets nothing before you click, and only what you accept is kept
- **Search in the text**: every place is marked, with who said it and when. Enter leads to the next one, and the sound goes there with you. "Muller" and "Mueller" find "Müller" as well
- **Listen while you write**: Ctrl and the full stop plays and stops, Ctrl and the comma goes back 5 seconds, and your cursor stays in the text. You can also hear a voice before you give it a name
- **Scribe in a window of its own**: install it from Chrome or Edge, and it has its own window and icon. A right click on the icon leads straight to "New meeting" or "New dictation", and "Open with Scribe" opens subtitles from the files of your computer
- **Fewer mistakes on a strong computer**: with a good graphics card, you can choose a more accurate speech recognition for German and English in your personal settings, once an administrator has loaded it. It runs in your browser, and its text comes a few seconds later
- **Changed your mind in the same meeting?** People decide on May 3 and an hour later take May 4: if the suggestions of the AI are switched on and it notices that, the entry says so and shows what was said. You decide whether to change it, also in calls in Talk and in the draft of the minutes
- **Suggested tasks** come with whoever takes them on, and "by next Friday" becomes a date. If you meant the other Friday, one click puts it in
- **Tasks belong to a person, not only to a name**: colleagues with an account stand there with their picture, and a task you post in a call reaches exactly this person. If two have the same name, Scribe asks which one is meant
- **Who is that?** In "Anna, could you …", a click on the name (or Alt and Enter) shows a colleague's picture and their tasks in the transcript. From there you can write to them in Talk or open their profile, and nobody is notified
- **Transcript and sound stay together**, wherever you move them in Files, and a new title is that of both. When you delete a transcript, you choose whether its sound goes as well
- **The screen stays on** while Scribe records and you can see it, and the title of the tab says for how long it has been recording
- **Speaking counts as being there**: if your organization signs out whoever does nothing for a while, a recording goes on as long as somebody speaks. One that is paused or silent for that long is finished and stored first

### Changed
- **Live text in Chrome is easier to read**: it has capitals and many of its full stops, in German and English, from Chrome 151 on (not yet in calls in Talk)
- **Video calls and other tabs, in Chrome**: the text of what you hear there appears while people speak, with nothing to set up, and the sound stays on your device
- **Reading along**, the large text for people who are hard of hearing, comes in passages, which begin after a pause or at the end of a sentence
- **Going on with a transcript in Talk** takes one click, and the button stands near the top as long as the call goes on
- **Your own headings stay** in their place when the more accurate text of a speech service arrives after the recording
- **"Remember for the future"** in "Correct a word" is now your choice: tick it for names and terms, and ordinary words stay as they are
- **Small things that help**: "Check names" leads from one voice without a name to the next, and Scribe tells you when the sharing of a tab has ended. If a recording is empty or you cannot find somebody to share with, it says what may help

### Fixed
- **Privacy, "Only on this device"**: pages that were already open when you chose it did not know of it yet. They still sent the sound to the speech service for the more accurate text and used the captions of Talk, if your organization has set these up (since 1.2.0). Now your choice counts from the next recording on, everywhere. If an earlier recording has no text at all, its sound still goes there to get one, and the page says so
- **Privacy, a live speech server that was replaced or switched off**: pages that were already open went on using it (since 1.2.0). Now Scribe asks at every start which one to use, and only a recording that is running stays with its server
- **Privacy, old addresses and API keys**: the administration settings show those that are still saved but no longer used, and one click removes them
- **Lost text, two people in the same transcript** on Nextcloud 34: in rare cases, nothing more got into the file, although both saw the whole text. Scribe now avoids that and puts such files right when you open them. If the file was changed elsewhere, you decide which text counts
- **Lost text, two people in the overview**: if one moved an entry while the other was typing in it, those words were lost. Now the entry waits until they have stopped, and only what is typed in the very moment it moves can still go missing
- **Calls in Talk, a transcript that began twice**: in rare cases, its title and the first sentences stood there twice, if somebody opened it in the very moment it was stored for the first time. Now Scribe stores it right at the start and invites others only then
- **Lost text, Chrome's speech recognition**: if it got stuck, the live text could stay away until the end. Now Scribe notices after a few seconds and starts it again
- **Names you correct** are stored at once, also if you close the page right after
- **The more accurate text** no longer repeats sentences, and keeps the people you clicked, also where the speech recognition leaves out the full stops
- **Everyday reliability**: pressing a button again on a slow connection makes no second message, document or file, and a transcript you choose in the list opens at its beginning

### For administrators
- **Please do once after the update:** if you run [workers for AI tasks](https://docs.nextcloud.com/server/latest/admin_manual/ai/overview.html#improve-ai-task-pickup-speed) or `occ background-job:worker`, start them again, because until then they keep the old program. Nextcloud All-in-One does that by itself within 5 minutes. Pages of Scribe that are still open have to be loaded once more
- **Your choice:** browsers now keep recordings until they are stored, and Scribe opens without a connection. Both can be switched off under **Administration settings → Scribe → Without a connection**, and [the guide](https://github.com/LexioJ/scribe/blob/main/docs/SETTINGS_GUIDE.md#without-a-connection) says what lies on a device, how long, and who can open it

## [1.4.4] - 2026-12-31

**For administrators who have set up a speech service or an AI for texts:** install this version. Then start your [workers for AI tasks](https://docs.nextcloud.com/server/latest/admin_manual/ai/overview.html#improve-ai-task-pickup-speed) again if you run any, because they keep the old program until then (Nextcloud All-in-One does that by itself every 5 minutes). The same goes for `occ background-job:worker`, if you use it instead of cron. Nothing else has to be done.

### Fixed
- **Recordings went to a speech service that had been switched off.** If a recording was still waiting for its more accurate text at that moment, its sound was sent all the same, with the API key. Since 1.2.0. The same happened if "Generate subtitles" was switched off in the AI settings of Nextcloud, and for some minutes if you had chosen another app for it there. Now Scribe asks right before every recording whether the service is still wanted
- **Texts went to an AI server that had been replaced or switched off**, as long as a worker for AI tasks was running that had started before, up to 5 minutes in Nextcloud All-in-One, otherwise until it was started again. Since 1.3.0. Texts that were already waiting for the AI of Nextcloud went there as well, mostly within a few minutes. Now Scribe reads the settings right before every text, and what is still waiting is cancelled if you choose another AI or none in the settings of Scribe

All of this only went to servers and services that you had entered or chosen yourself, never anywhere else. Whoever has not set up any of them, or has never changed or switched off one, is not concerned.

Not repaired yet: if you replace your server for live speech recognition (WhisperLiveKit) or switch it off, a page of Scribe that is open goes on using the old one until it is loaded again. So ask people to do that after such a change.

### Changed
- If the speech service is switched off while a recording is waiting, Scribe tries for some minutes whether there is one again. After that, your text from the recording stays as it is. If there is no text yet, or if you have imported a recording, it waits up to a day, and then a notification says why there is no text

## [1.4.3] - 2026-12-31

### Fixed
- **Sharing a tab in Chrome often failed if nothing moved in it**, for example a talk with slides or a paused film. After some seconds Scribe said "No sound was shared", although you had chosen everything correctly. Nothing was recorded by then, so nothing was lost
- If the browser fails to share for another reason, Scribe says so, and one click shares again

## [1.4.2] - 2026-12-31

### Fixed
- **A recording could be lost** if your administrators have set up a service for the more accurate text and speech recognition stopped before the first word, for example because its server was away. The page said that the text comes after the end, but then the empty transcript was deleted, and the sound with it. Now the text comes as promised, also in a dictation. If you had continued a dictation, it comes as a file of its own. If the sound cannot be sent, Scribe tries longer, tells you if it did not work, and leaves no empty transcript behind. If the service is away as well, it is asked again for a day, and no longer for only a quarter of an hour

## [1.4.1] - 2026-12-31

### Fixed
- **Whisper in the browser did not start** where the apps of Nextcloud lie in another folder, as in its Docker image, or where Nextcloud runs in a subfolder, as in `example.org/nextcloud`. In a subfolder, Scribe could not store transcripts either

## [1.4.0] - 2026-12-31

### Added
- **The agenda of a call in the transcript**: if the [Agenda Bot](https://apps.nextcloud.com/apps/agenda_bot) is switched on in a conversation in Talk, its agenda stands at the top of the transcript from the beginning, with the time at which each item began. It follows the bot during the call, and at the end it says what was not reached. A line in the tab says where the meeting is, for example "2 of 4: Hiring". What you change in these lines stays. It is called as in the bot you have chosen, in German "Agenda" or "Tagesordnung". Templates for minutes can use `{{Agenda}}`
- **The planned time of each item**: if the Agenda Bot knows how many minutes you have planned, the line in the tab says how the time stands, for example "2 of 4: Hiring · 6 of 10 min", in the overview as well. When the time is over, it gets a small clock and an amber edge, without a sound or a message. The planned minutes also stand in the transcript and in the minutes, with what an item really took where that is certain
- **Look through the text**: nobody wrote anything down during the meeting? The AI reads the finished transcript, also an old one or that of a call, and suggests decisions, tasks, open questions and notes, each with the place where it was said. You accept what is right. The button is there if your administrators have set up an AI for texts. [Which models are good enough](https://github.com/LexioJ/scribe/blob/main/docs/SETTINGS_GUIDE.md#for-look-through-the-text)
- **Calls in Talk without the mouse**: one key each writes down a decision, a task, an open question or a note, as in meetings. The letters stand on the buttons, and work as long as the Scribe tab is open and you are not writing. The keys of Talk stay as they are
- **Look back while you read along**: all of the talk stays there, and nothing pulls you to the end while you look something up. Below the text you see what is being said right now, and one click leads back to it. The keys ← and → go from passage to passage, and so do two small buttons
- **Remove somebody from the list during a recording**: behind the pencil beside the name, as long as nothing was heard from them. Before, only the key `-` did that, and only for the last one
- **Tidying up a dictation** marks sentences that nobody has dictated, and one click leaves them out. Not every one is found, so please read the text

### Changed
- **The transcript has a clear structure**: as soon as something stands in the overview, "Decisions", "Tasks", "Open questions" and "Notes" are real headings, and what was said stands below a heading "Transcript". So the outline of the text editor leads you there. The same if a call has an agenda. Transcripts you have already stay as they are, and you can go on writing in them. If you put headings of your own between the sections, the more accurate text comes as a second file, so that none of them is lost
- **Whoever clicks along gets the right names**, with Whisper in the browser: when people take turns quickly, their words are now divided where the other one begins to speak, a little before your click. Before, about 40 of 100 words stood below the wrong person, now fewer than 20. The more accurate text uses these moments as well
- **On a busy computer** Scribe says so if words may be missing, during the recording and at the end
- **The place you are looking for is marked in yellow**, like with a text marker: name, time and what was said. It stays until you click or type something, and no longer vanishes after a few seconds. The same for a click on the timeline, the time of an entry in the overview, "Check names", "Show the next one" in a draft of minutes, and in calls in Talk
- **Nobody is added twice** to a meeting: "Add person" leaves out whoever is there already. If you type their name, Scribe says so. Two people with the same name are still possible, and the list shows which is which
- **Fewer suggestions to go through** after a long meeting: decisions, tasks and open questions of the AI all stand there as before, but of its notes only about one for every five minutes. "12 more notes from the AI" below them shows the others
- **"Check names"** begins with the first voice that has no name yet
- **A tidied dictation is ready to send**: no title, no "(tidied)" and no date stand above the text any more. They are in the file name and in your dictation. "Copy text" of a dictation copies only what you have dictated
- **Own words** you enter in the settings count from the next recording on, also in a tab that is already open
- As long as buttons such as "Correct a word" are grey, a line below them says when they can be used again
- **The first recording in Firefox and Brave** begins at once. These browsers ask before they load their own speech recognition, and nobody waits for the answer any more: until it is there, the text comes a few seconds later. If you say no, you are not asked again for a week. In your personal settings you can load it at any time
- **What you keep from reading along** is called "Lecture" instead of "Conversation". The start page says that reading along saves nothing until you choose "Keep text"
- **The question before reading along** can be answered truthfully in a hall: you confirm that whoever is speaking knows about it and agrees, no longer that everyone present does. It also says what is true there: Scribe does not store the sound, and the text only if you choose "Keep text". For meetings and calls nothing changes. **Administrators**: if your rules want the consent of everyone present for reading along as well, please tell your users
- **For administrators**: as long as Nextcloud has no AI, "AI of this Nextcloud" says "Waits for an AI", and that no text goes to one until then

### Fixed
- **Doubled sentences**: with Whisper in the browser, whole sentences could still stand in the live text twice now and then. That is rare now
- **The time of a suggestion** leads more often to the right place. If something was changed later, for example a date, it sometimes led to the old one
- **Suggestions of the AI** that consisted only of a "-" or a "(" no longer appear. Small models caused that now and then
- **After you corrected a name** in a transcript, the new picture stood beside the old name until you opened the transcript again. The right name was stored all the time
- **Microphone in a call**: whoever typed on after saving an entry could switch their microphone or camera by accident, and so could the space bar on a button of Scribe
- **If a call ends while you are writing a task**, you go on typing where you were, and a date without a text is kept as well
- **Days in tasks**: "by the Friday before the premiere" no longer becomes the date of this Friday. If the AI reads the end of a transcript only later, "by tomorrow" counts from the day of the recording
- **Dictations** no longer get a new paragraph in the middle of a sentence, if a server believes to hear a second voice
- **Warnings during a recording** can be read from their beginning in small windows too, and the buttons keep their place
- **While you wait for the AI**, a lost connection no longer ends the draft at once. The page says that it is trying again by itself, and you can cancel at any time
- **After a long pause** Scribe no longer says that text is missing, although nothing is
- "Check names" began at the end of a transcript. If you have asked your computer for less motion, a typed name went nowhere there
- Leaving the settings with an own word that is not saved yet lost it without a word. Now the browser asks
- The buttons above a transcript no longer move while it is opening
- On an enlarged page, the keyboard no longer leads to entries that lie behind the four buttons of the overview
- On an enlarged page, "Skip to the text" did nothing while the overview was in sight. Now it shows the text, with the cursor in it
- Minutes of a transcript whose title begins with "Minutes" no longer have that word in their file name twice
- If your transcripts could not be loaded, the button says "Load the list again". Beside a text that is not saved, "Try again" stood there twice
- **Chinese, Japanese and Thai**: no spaces between the words of the more accurate text
- **Screen readers** read every sentence once while you read along, not all of the text with every new word. The main heading of the page says "Scribe", and no longer only the name of your Nextcloud
- A percent sign no longer stands there twice now and then, and "Kolleg(innen)" is one word
- **For administrators**: loading the Whisper model goes on after a broken connection. The page shows that it is still loading, also when you open it again, and says when the disk is too full. The log no longer says "Downloaded size differs from expected"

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
