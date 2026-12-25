---
name: release-exposure-audit
description: Checks a build you are about to ship for what it gives away to anyone with a copy - source maps that embed the original source, credentials, .env and key files, debug symbols, developer paths, and Electron fuses left open - by reading the packaged artifact itself (app bundle, folder, ASAR, APK, IPA, JAR, zip or executable) and reporting each check as exposed, not found or unknown with a fix. Use when preparing a desktop, mobile, web or command-line release, when asked what someone could recover from a shipped app, or to add a packaging check to CI.
license: MIT
compatibility: Any Agent Skills host. Needs Node 18+. Reads local files only; no network.
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: security
  kete-loom/risk: read-only
  kete-loom/requires: "node"
  kete-loom/owner: "Kete-org"
---

# Release exposure audit

Source reviews look at the repository. Attackers look at the download. Packaging adds things nobody reviewed, so audit the **finished artifact**, the exact file users get.

Neighbours: `security-review` and `code-scanning` for the source, `dependency-audit` for known-vulnerable packages, `reverse-engineering` to go deeper into someone else's artifact.

## 1. Get the real artifact

Ask for the file that will be published, or build it with the project's own release command. A development build gives false alarms and hides real ones. Audit each platform's package: they are assembled differently.

Only audit software the user makes or is authorised to test. For someone else's app, use `reverse-engineering`, which starts with authority.

## 2. Run the audit

```
node scripts/exposure.js <file or folder> [--json] [--fail-on high]
```

It opens folders, ASAR and zip-based packages (APK, AAB, IPA, JAR, NuGet, VSIX…) in memory, and never runs or changes the build. Credentials are shown by kind and location, never by value. Don't print the value yourself either.

Installers and other archives (`.dmg`, `.msi`, `.deb`, `.tar`, `.7z`, self-extracting `.exe`) are not opened and are listed as not read: unpack or mount them, then audit the folder.

## 3. Read the result

- **exposed**: found. Confirm it at the location before reporting it.
- **not-found**: not in what was read. That is not "secure".
- **unknown**: something could not be read. Say what. Never report unknown as a pass.
- **not-applicable**: for example, no Electron here.

Then judge each hit:

| Hit | Ask |
|---|---|
| Credential | Is it live and secret? Some keys are meant for clients (Stripe `pk_`, Firebase and Maps browser keys); those need restrictions, not removal. Never test a key by using it. A real secret is **revoked and replaced**, even if the release is pulled: downloads can't be recalled |
| Credential in a dependency | Often a test fixture. Check whether the file needs to ship at all |
| Source map with source | Whose source? A library's is noise, your own is the finding |
| Build path | Low on its own. It names users, projects and sometimes unreleased products |
| Electron fuse | `RunAsNode` lets other software use your signed app as a Node.js runtime. The app loses `child_process.fork` when it is off, so check for that first |

Hiding is not a fix. Minifying, encoding or splitting a secret only delays someone. If the app needs a secret, move the call to a server you control.

## 4. Cover what it does not

The script lists what it did not assess. Do these when they apply and the tools exist, and otherwise list them as not checked:

- Signing: `codesign --verify --deep --strict` and `spctl -a -vv` on macOS, `signtool verify /pa` on Windows, `apksigner verify`.
- Android: `debuggable`, `allowBackup`, exported components, `usesCleartextTraffic` in the merged manifest.
- Hardening: `checksec` for ELF and PE.
- Test accounts, internal hostnames, staging URLs, feature names: search the extracted text for the project's own words.

## 5. Fix and keep it fixed

Fix the **packaging** (an allowlist of files to include beats a list to exclude), rebuild, and run the audit on the new artifact. Then add it to the release job after packaging and before publishing, with `--fail-on high`: it exits 1 when something high is exposed. In CI, also fail when `coverage.unread_count` in the `--json` output is above 0, because `unknown` does not change the exit code.

## Report

```
## Release exposure: <artifact, version, platform>
Read: <n> files; could not read: <n and why>
| Severity | What | Where | Real or noise, and why | Fix |
Revoke now: <kind and location, or none>
Unknown or not assessed: <list>
```

Close with what to do before shipping. Don't call the build secure; this shows only what a copy gives away.
