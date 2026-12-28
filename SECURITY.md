# Security

## Reporting a vulnerability

Please do not open a public issue. Use [GitHub's private vulnerability reporting](https://github.com/LexioJ/scribe/security/advisories/new) and describe how to reproduce the problem. Only the latest release receives fixes.

## How Scribe protects data

### Sound
- Live speech recognition runs in the browser or on the WhisperLiveKit server of the organization. The browser's own recognition is only used in its on-device mode.
- WhisperLiveKit (0.2.29) writes everything that is said into its log unless it is started with `--log-level WARNING`. Scribe cannot change that from outside.
- Sound for the more accurate text goes to the service the administrator has set up, which may be a cloud service. Live recordings of users who chose "Only on this device" are left out, but not recordings they import themselves. Until then it lies in the app's storage, not in the user's files. It is deleted after success, after the last failed attempt, when the user account is deleted, when the app is disabled or removed, and after 7 days in any case. Settings, the encrypted key and the tables stay, because the app may come back; [how to remove them](docs/SETTINGS_GUIDE.md#removing-scribe).
- A recording shared without permission to download cannot be turned into text.
- This sound does not count towards the quota of a user. So there are limits: 2 GB for each recording and 20 at the same time.
- The sound of a call in Talk is never stored. In an end-to-end encrypted call only the browser recognizes speech. The transcript itself is readable on the server.

### Access
- Every endpoint requires a login. Endpoints for settings of the whole instance and for managing templates are for administrators only.
- Nextcloud's CSRF protection covers every request that changes something. Exceptions are the page itself and downloads of templates and model files, which only read.
- Users can only reach files they have access to, and only their own recordings.
- About calls in Talk, Scribe stores which transcript and which minutes belong to which call of which conversation, who made them, start and end. Others get to know only documents that stand in the chat of the conversation. An entry disappears with the file, the conversation or the account.
- If several people work on the notes of a call, open suggestions are kept on the server for a day at most. Scribe checks on every request whether somebody is still in the conversation and has the necessary role. Guests cannot take part.

### Keys and addresses
- The API key of the speech server is stored encrypted and never sent to the browser. It is removed when the address changes to another server.
- Administrators may enter addresses in their own network. Requests to them come from the Nextcloud server.

### Content
- Transcripts and names are treated as untrusted. They are inserted as text, not as HTML.
- Word templates with macros or a DOCTYPE are refused.
- What people say is passed to the AI as a record, not as instructions. Language models can still be misled, so every draft has to be checked before a document is created.

### Network
- The Content Security Policy only allows a connection to the WhisperLiveKit server that was set up. Browsers block unencrypted addresses (`ws://`) on HTTPS pages.
- The Whisper model is downloaded once from huggingface.co by the server, in one fixed version. Files with another checksum are refused.
