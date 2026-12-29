# Security policy

## Supported versions

Only the latest release gets security fixes.

## Report a vulnerability

Please do not open a public issue. Use
[private vulnerability reporting](https://github.com/vaibhavhariramani/cutline-studio/security/advisories/new) and
include the version, your system, and the steps to reproduce the problem.

Especially useful: ways for a project file, media file or web page to run code or read files it should not, ways to
get at the stored API key, ways for a motion graphic's page to reach the network or your files, and ways around the secret of
the connection for other agents or the captioner server's pairing.

## What to expect

This is a volunteer project. You will get an answer as soon as the maintainer can give one, credit in the release
notes if you want it, and a fix before the details are made public.

## Worth knowing

- The installer is not code-signed yet. Download it only from this repository's Releases page, and compare it with
  the published `SHA256SUMS.txt`.
- The captioner server has no login and is meant for your own computer. Keep it bound to `127.0.0.1`.
