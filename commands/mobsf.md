---
name: mobsf
description: Scan an Android or iOS app with MobSF offline, prove which findings are real, check what the scanners miss, and rescan after fixes.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: security
  kete-loom/risk: runs-commands
  kete-loom/argument-hint: "[app file, source folder or MobSF report]"
  kete-loom/owner: "Kete-org"
---

Check the security of the mobile app named below. Report first; change code only after the user agrees.

If nothing is named, look for a mobile project here (`AndroidManifest.xml`, `Info.plist`, `pubspec.yaml`, a React Native `package.json`) and its newest release build, say what you found, and use it. If there is none, ask and stop.

If the `mobile-app-security` skill is available, follow it. Otherwise:

1. Make sure the user owns the app or has permission. If not, stop.
2. Scan the source with `mobsfscan --json <folder>` and the release build with a **local** MobSF, reachable only from this computer. Never use a public scanner. Ask before downloading either tool.
3. Check that the scan saw something. Zero results can mean zero files read, a language it doesn't support (Dart, C#), or the app's own package skipped as a library. List each gap as "not checked".
4. For every high and warning, open the code and decide: real (attacker, steps, harm), false alarm (the reason) or can't tell. Rank by harm, not by the tool's label.
5. Search for what scanners miss: logins in web addresses, tokens written in the code, base64-hidden values, passwords in plain storage, PINs checked on the phone, code loaded from outside, payment secret keys, amounts trusted from the phone.
6. Report the real ones with `file:line` and a fix, the false alarms with reasons, and what was not checked. Never show a whole secret, and say to revoke one that has shipped.
7. After approved fixes, rescan the same way and compare. Never call the app secure.

App: $ARGUMENTS
