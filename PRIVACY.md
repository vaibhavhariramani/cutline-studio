# Privacy policy

Cutline Studio is a video editor that runs on your computer. This policy covers the app as
distributed through GitHub and the Microsoft Store. Last updated: 22 December 2026.

## What stays on your computer

- Your projects, media, preview copies, exports and settings. The app has no account, no
  server and no analytics, and it does not collect telemetry.
- Your Anthropic API key, if you add one. It is encrypted with Windows' data protection for your
  user account and stored in the app's settings file. It is never sent anywhere except to
  Anthropic's API, as described below.
- The "Projects on this computer" scan. It runs only when you start it, only reads folder and
  file names on your drives (and the project list that Claude Code keeps in your user folder),
  and keeps the results in the app's settings file. Nothing from the scan leaves your computer.

## What is sent to Anthropic, and when

Only when you use the Assistant panel, the app sends a request to Anthropic's API
(`api.anthropic.com`) using your own API key. A request contains:

- what you typed, and the earlier messages of that project's conversation;
- facts about the project that the assistant asks for: track and clip names, times, the words of
  text clips and captions, media file names;
- when the assistant asks to look at the picture, a small JPEG of the frame in the preview.

Your video and audio files themselves are not uploaded. Anthropic handles this data under its
own terms and privacy policy (https://www.anthropic.com/legal/privacy) and under the terms of
your API account. Use of the API is billed to your Anthropic account.

## Other connections

If you press *Install* in the Captions tab, the app downloads the whisper.cpp speech engine and a speech
model once. After that captions are made offline. The app does not check for updates or load anything
else from the internet apart from the Anthropic API requests above. Links in the Help menu open in your browser.

## Children

The app is not directed at children and collects no personal information from anyone.

## Contact

Questions or requests: open an issue at https://github.com/vaibhavhariramani/cutline-studio/issues
