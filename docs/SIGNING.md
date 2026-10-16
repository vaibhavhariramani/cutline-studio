# Signing the Windows installer

An unsigned installer makes Windows SmartScreen say "Windows protected your PC" and name an
unknown publisher. Signing fixes the publisher name. It does **not**, on its own, make the
warning go away on day one:

- Since 2024, SmartScreen treats EV and OV certificates the same. A new signed file still warns
  until it has built up download reputation; reputation is earned per file and per publisher, so
  every release starts again ([Microsoft: SmartScreen reputation](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation)).
- The only distribution with no warning from the first download is the **Microsoft Store**.

## Choices

| Route | Cost | Who can use it | Warning |
|---|---|---|---|
| Microsoft Store (MSIX) | Developer account; Microsoft signs the package | Individuals and companies | None |
| OV code-signing certificate (e.g. Certum, SSL.com, Sectigo) | about €50 to €120 a year | Individuals (ID check) | Publisher shown; warning fades as reputation builds |
| Azure Artifact Signing (formerly Trusted Signing) | about $9.99 a month | Individuals only in the USA and Canada; organisations in more countries | Same as OV |
| Self-signed certificate | Free | Anyone | No help: Windows does not trust it |

Since 2023 a code-signing key must live on a hardware token or a cloud HSM, so certificates no
longer come as a plain `.pfx` file. Cloud products (Certum SimplySign, SSL.com eSigner) install
a virtual card on your PC; Windows then sees the certificate in your certificate store.

## Build a signed installer

**Certificate in the Windows certificate store** (a USB token, or a cloud product's virtual card):

```powershell
$env:CSC_NAME = "Your Name"   # the certificate's subject name
npm run dist:signed
```

**Certificate as a file** (only if your provider still issues one):

```powershell
$env:CSC_LINK = "C:\path\to\certificate.pfx"
$env:CSC_KEY_PASSWORD = "…"
npm run dist
```

electron-builder signs the app, ffmpeg, ffprobe, the uninstaller and the installer, and
timestamps each signature. Check the result in the installer's Properties → Digital Signatures.
Never commit a certificate or its password.

## Microsoft Store

electron-builder can build an MSIX/APPX package (`--win appx`). It needs the identity values
Partner Center gives you (`identityName`, `publisher`, `publisherDisplayName`) in an `appx` block
of the build configuration. Microsoft signs Store packages, so users see no SmartScreen
warning. Store review applies; this route has not been tried for Cutline Studio yet.
