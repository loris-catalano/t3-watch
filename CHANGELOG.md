# What's new

The app is not stable yet: all versions are 0.x. In parentheses, the number used before renumbering.

## 0.9.0

- Replies fill the circle: lines as wide as the screen, about three times the text per screen.
- Browse with a swipe up or down, no arrows. Actions appear only on the last page.
- The app must be reinstalled on the watch.

## 0.8.0

- T3 Connect lets you open, read and continue chats on mobile data too, using the Cloudflare tunnel already active in T3 Code.
- In this mode, **Dictate** opens the system voice. Authorization is renewed from Zepp without reinstalling the app.

## 0.7.0

- In a new chat you choose the provider: the button above **Dictate** shows the one in use with its model, and on tap lists those ready in T3.
- The choice stays for later chats. If you make none, the app follows the last provider used in T3.
- The app must be reinstalled on the watch.

## 0.6.2

- You can dictate several times in a row: after the first recording the watch used to answer “Microphone unavailable”.
- The pause is recognized even where there is noise or other people talking: only the voice of the person dictating counts. If the background is too loud, it still ends with a tap.
- If the microphone errors, the app retries once by itself, and the Mac log says which step failed.
- The app must be reinstalled on the watch.

## 0.6.1

- Dictation no longer stays stuck on “Opening the microphone…” if the watch delivers the audio only at the end.
- **Retry** is enough once, even if the bridge restarted in the meantime or forgot the audio.
- Cancelling the system voice goes back to the draft, instead of staying on “Preparing the microphone…”.
- Prompts up to 3000 characters. If the text is too long, **Back** returns to the previous draft.
- The screen stays on during long sends, and a Mac error during recording no longer leaves “Transcribing…” forever.
- The app must be reinstalled on the watch.

## 0.6.0

- **Dictate** turns the microphone on right away and stops by itself when you stop talking, or on tap. The Mac transcribes, locally.
- The draft can be extended with **+ Dictate**. Nothing is sent without **Send**.
- If the microphone or the Mac do not cooperate, **Retry**, **System voice** and **Type** remain.
- In the chat list, long titles really take two lines, and returning from a chat brings you back to the same spot.
- The app must be reinstalled on the watch.

## 0.5.0

- **Chat** instead of Last chat: the last 10 T3 chats, including those started on the Mac, and **Show more** to continue.
- Replies and updates always concern only the open chat.
- Interrupted or unanswered chats can be continued from the wrist.
- The app must be reinstalled on the watch.

## 0.4.0 (was 2.0.0)

- Open a new chat in a T3 project and keep replying from the wrist.
- No more codes or pairing: the Mac's address and key are inside the app.
- The bridge starts by itself at every Mac login.

## 0.3.1 (was 1.2.1)

- Fixed the watch restart caused by `@zos/crypto`.
- Pairing resumes after closing and reopening the app.

## 0.3.0 (was 1.2.0)

- The menu opens right away, with separate checks for Zepp and for the Mac.

## 0.2.0 (was 1.1.0)

- Pairing from the wrist with confirmation on the Mac.

## 0.1.0 (was 1.0.0)

- First version: dictation, keyboard and reading T3 Code replies.
- Installation with the Zepp scanner QR code.
