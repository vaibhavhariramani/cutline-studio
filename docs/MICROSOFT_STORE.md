# Publishing Cutline Studio on the Microsoft Store

Store apps are signed by Microsoft, so people who install from the Store see no SmartScreen
warning. The steps marked **You** need your Microsoft account and identity; the rest is done.

## What is ready

- `npm run dist:store` builds `release/Cutline-Studio-<version>.appx`, an MSIX-family package for
  the Store (unsigned, as the Store expects: Microsoft signs it).
- Tile and logo images in `build/appx/`.
- The package was test-installed on Windows 11 (Developer Mode, a test identity), started
  inside the app container, opened a project and exported a video with its bundled ffmpeg.
- A privacy policy (`PRIVACY.md`), listing text (`docs/store-listing.md`) and screenshots
  (`docs/store-screenshots/`).

## Steps

1. **You: create the developer account.** Go to https://storedeveloper.microsoft.com, sign in
   with your Microsoft account, choose *Individual*, and verify your identity (ID scan and
   selfie). Individual registration is free.
2. **You: reserve the name.** In Partner Center: *Apps and games → New product → MSIX or PWA
   app*, reserve **Cutline Studio** (or another name if that one is taken).
3. **You: copy the identity.** Open the app → *Product management → Product identity*. Copy:
   - `Package/Identity/Name` (looks like `12345YourName.CutlineStudio`)
   - `Package/Identity/Publisher` (looks like `CN=ABCDEF12-3456-…`)
   - `Package/Properties/PublisherDisplayName` (your publisher name)

   Put them in `store-identity.json` in the project folder (or send them to Claude to do it):

   ```json
   { "identityName": "…", "publisher": "CN=…", "publisherDisplayName": "…" }
   ```
4. **Build:** `npm run dist:store` → `release/Cutline-Studio-0.1.0.appx`.
5. **Optional, recommended: check it like the Store does.** In an *administrator* terminal:

   ```powershell
   & "C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe" test -appxpackagepath "B:\cutline-studio\release\Cutline-Studio-0.1.0.appx" -reportoutputpath "B:\cutline-studio\release\wack.xml"
   ```
6. **You: start a submission** in Partner Center and fill in:
   - **Pricing and availability**: Free, the markets you want.
   - **Properties**: category *Photo & video*; support contact: the GitHub issues page; privacy
     policy URL: `https://github.com/vaibhavhariramani/cutline-studio/blob/main/PRIVACY.md`.
   - **Age ratings**: answer the questionnaire (no violence, no user-to-user communication, no
     purchases; the app connects to the internet only for the optional AI assistant).
   - **Packages**: upload the `.appx`.
   - **Store listings**: paste from `docs/store-listing.md`; upload the screenshots.
   - **Submission options → restricted capability `runFullTrust`**: explain *"Cutline Studio is
     a desktop (Electron) video editor. It needs full trust to read and write the user's media
     and project files and to run the bundled ffmpeg encoder for preview copies and export."*
7. Submit. Certification usually takes from a few hours to a few days.

## After it is live

- Each update: raise `version` in `package.json`, `npm run dist:store`, new submission with the
  new package.
- The GitHub installer (`npm run dist`) stays unsigned; point people to the Store link instead.
- Store installs keep their own settings (Windows gives packaged apps their own app-data
  folder), so a Store install and a GitHub install on the same PC do not share recent projects.
- Only one copy of the app runs at a time; with both installed, starting one while the other is
  open brings the open one to the front.
