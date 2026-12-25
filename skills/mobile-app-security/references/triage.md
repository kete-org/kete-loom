# Triage guide for MobSF and mobsfscan

Look the rule up here, open the code, then decide. "Usually" is not a verdict.

## Android settings

| Finding | Real when | False alarm when |
|---|---|---|
| Exported activity, service, receiver or provider | Another app can start it and gets data or an action: it skips the login screen, starts recording, reads or writes a database, trusts extras | It is the launcher screen, or it checks a signature-level permission or the caller. A library's receiver guarded by a system permission |
| Intent redirection | It starts an intent taken from another app's extras: this opens your private screens to them | The target is fixed, or checked against a list |
| Deep link | A parameter reaches a WebView, a payment, a file path or an account change with no confirmation | It only opens a public screen. `https` links still need verified App Links |
| `allowBackup` | Tokens or personal data sit in backed-up files | Sensitive files are excluded in the backup rules for old and new Android versions |
| Debuggable, debug certificate | It is in the **release** build | You scanned a debug build. Scan the right one |
| Clear-text traffic | A real host the app talks to allows `http` | Only `localhost` or an emulator address, and only in debug |
| Old minimum Android version | The app relies on something those versions lack or have broken | It is a support decision: tell the user the oldest version still patched, don't call it a hole |
| Janus, v1 signature | v1 is used and Android 5 to 8.0 is supported | Minimum version is above that |
| Task hijacking, StrandHogg | An exported screen takes passwords or payments on the affected Android versions | Minimum version is past the affected ones. Check the version named in the finding |

## iOS settings

| Finding | Real when | False alarm when |
|---|---|---|
| `NSAllowsArbitraryLoads` | Any real host uses `http` | An override for one media or local host. Ask for the narrow exception instead |
| Debuggable (`get-task-allow`) | It is in the App Store build | It is a development build |
| "Not encrypted" | Never by itself: the App Store encrypts on upload | Nearly always, for a build you made |
| Missing stack canary or ARC, on Swift libraries | A C or Objective-C library of your own | Apple's Swift runtime, or "symbols stripped, cannot identify" |
| Insecure functions (`strcpy`, `random`) | Your code passes outside data to them | They come from a library or runtime. Look at who calls them |

## Code

| Finding | Real when | False alarm when |
|---|---|---|
| Raw SQL | Text from a user, another app or the network is joined into the query | Every part is fixed text, such as creating tables |
| Hardcoded key or password | It unlocks something: a payment secret key, a signing key, an admin login, the key for data the app encrypts | A public identifier made to ship, such as a payment **public** key or a Firebase or Maps key. Check those are limited to this app and to the needed APIs |
| ECB, CBC without a check, fixed IV | It protects data someone else could read or change | A dead code path, or a library you can't reach |
| MD5, SHA-1 | Used for passwords, signatures or tokens | A cache name or a file checksum |
| Weak random | Makes a token, code, key or reference | Animation, shuffle, retry delay |
| Logging | Tokens, personal or card data are written in the release build | Fixed messages, or the build removes the calls. Check the build rules |
| WebView with JavaScript or file access | It loads an address or page that someone else controls, or exposes a native bridge | Only bundled pages, with file access off |
| Deserialization | The bytes come from shared storage, another app or the network | Private storage only the app writes |
| Trust-all certificates | In any code that ships | Nothing makes this fine in a release |

## Missing protections

"No root detection", "no pinning", "no screenshot block", "no tapjacking protection" are choices. They slow down attackers; they don't stop them. Raise them for banking, payments, health and identity apps, at low priority, unless something depends on them. Pinning also needs a plan for changing certificates.

## Secrets listed from a build

Many are not secrets: labels such as `login_password: "Password:"`, elliptic curve constants, long symbol names. Judge by what the value opens. **Don't try a key against a live service** to see if it works; ask the owner to check in the provider's console.
