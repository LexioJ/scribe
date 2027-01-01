# Security

## Reporting a vulnerability

Please do not open a public issue. Use [GitHub's private vulnerability reporting](https://github.com/LexioJ/scribe/security/advisories/new) and describe how to reproduce the problem. Only the latest release receives fixes.

## How Scribe protects data

### Sound
- Live speech recognition runs in the browser or on the WhisperLiveKit server of the organization. The browser's own recognition is only used in its on-device mode. Chrome loads a language pack from Google for it, once for each computer and language. Firefox loads its model from Mozilla (model-hub.mozilla.org) after asking the user. As long as it is missing, Firefox also asks there whether it exists when a recording begins, or when Scribe looks whether it has arrived; opening the settings alone asks nothing before somebody has wanted the model. Brave loads its model for English from Brave after asking the user. The sound stays on the computer.
- WhisperLiveKit (0.2.29) writes everything that is said into its log unless it is started with `--log-level WARNING`. Scribe cannot change that from outside.
- Sound for the more accurate text goes to the service the administrator has set up, which may be a cloud service. Live recordings of users who chose "Only on this device" are left out, but not recordings they import themselves, nor one they made before that choice if it has no text at all yet. Until then it lies in the app's storage, not in the user's files. It is deleted after success, after the last failed attempt, when the user account is deleted, when the app is disabled or removed, and after 7 days in any case. Settings, the encrypted keys and the tables stay, because the app may come back; [how to remove them](docs/SETTINGS_GUIDE.md#removing-scribe).
- Own words (names and technical terms) go along to an own speech server or service, so that it spells them right. Not through the speech recognition of Nextcloud.
- Scribe can only delete its own copies. What a speech service or an AI keeps is up to whoever runs it.
- Live sound goes to exactly the WhisperLiveKit address the administrator has entered. Scribe cannot check whether that server belongs to the organization.
- Reading along never stores any sound.
- Deleting after 7 days, after a day and the like is done by the background jobs of Nextcloud. They have to run, best by cron: without them, nothing is cleaned up.
- A recording shared without permission to download cannot be turned into text.
- This sound does not count towards the quota of a user. So there are limits: 2 GB for each recording and 20 at the same time.
- The sound of a call in Talk is never stored. In an end-to-end encrypted call only the browser recognizes speech. The transcript itself is readable on the server.

### Texts for the AI
- Minutes, suggestions and tidied dictations go to the AI the administrator has chosen, which may be a cloud service, and only if a user asks for it. Suggestions stay on for later calls or meetings until they are switched off.
- Scribe deletes request and answer as soon as they were used. What a closed browser leaves behind goes after about a day at the latest, and when the app is disabled or removed.

### Access
- Every endpoint requires a login. Endpoints for settings of the whole instance and for managing templates are for administrators only.
- Nextcloud's CSRF protection covers every request that changes something. Exceptions are the page itself and downloads of templates and model files, which only read.
- Users can only reach files they have access to, and only their own recordings.
- About calls in Talk, Scribe stores which transcript and which minutes belong to which call of which conversation, who made them, start and end. Others get to know only documents that stand in the chat of the conversation. An entry disappears with the file, the conversation or the account.
- If several people work on the notes of a call, open suggestions are kept on the server for a day at most. Scribe checks on every request whether somebody is still in the conversation and has the necessary role. Guests cannot take part.

### On the device
- Until a recording is stored on the server, the browser keeps a copy of its text and sound, encrypted, with a key of its own for each recording. As soon as everything is stored, the copy is deleted. What cannot be stored goes after 30 days at the earliest, when somebody opens Scribe in that browser. Reading along and calls in Talk keep nothing there. Administrators can switch this off.
- To open Scribe without a connection, the browser keeps the program and the page of the user, encrypted. Whoever has not signed out leaves this open for others who use the same browser: without a connection they can see that page, and read recordings that lost their connection and still wait. Signing out deletes the keys for both, also with SAML or OpenID Connect. If the session ends elsewhere, they go with the next page of Nextcloud. So on a shared computer, sign out. [docs/SETTINGS_GUIDE.md](docs/SETTINGS_GUIDE.md#without-a-connection) says what this protects from, and what not.

### Keys and addresses
- The API keys of the servers for speech and for texts are stored encrypted and never sent to the browser. A key is removed when the address changes to another server.
- Administrators may enter addresses in their own network. Requests to them come from the Nextcloud server.

### Content
- Transcripts and names are treated as untrusted. They are inserted as text, not as HTML.
- Word templates with macros or a DOCTYPE are refused.
- What people say is passed to the AI as a record, not as instructions. Language models can still be misled, so every draft has to be checked before a document is created.

### Network
- The Content Security Policy only allows a connection to the WhisperLiveKit server that was set up. Browsers block unencrypted addresses (`ws://`) on HTTPS pages.
- The Whisper model and the more accurate one are downloaded once from huggingface.co by the server, each in one fixed version. Files with another checksum are refused.
