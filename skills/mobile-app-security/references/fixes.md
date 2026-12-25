# Fixes by platform

Check names and versions against the platform's current documentation before writing code; these change. Prefer what the project already uses.

## Any platform

| Problem | Fix |
|---|---|
| Secret in the app | Revoke it. Call your own server, which holds the new one. Hiding it better in the app is not a fix |
| Price or payment result trusted from the phone | The server sets the amount and confirms with the provider before giving value |
| PIN or role checked on the phone | The server checks, with a limit on tries |
| Public key open to anyone | Limit it to this app and the needed APIs in the provider's console |

## Android

| Problem | Fix |
|---|---|
| Exported by mistake | `android:exported="false"`. If other apps need it: a signature-level permission, and treat every extra as hostile |
| Intent redirection | Don't start intents from extras. If you must, check the target against a fixed list |
| SQL joined from text | Bound arguments (`query(..., selectionArgs)`, Room `@Query` with parameters) |
| Tokens in plain preferences | Encrypt with a key held in the Android Keystore. Plan how existing users' data moves |
| ECB or fixed IV | AES-GCM, letting the cipher make a new IV each time and storing it with the data. Old data needs a one-time migration |
| WebView | JavaScript and file access off unless needed; only load listed `https` hosts |
| Clear text | Turn it off in the network security config; put development hosts in `debug-overrides` or a debug-only file |
| Logs | Remove calls in release through the build rules, and never pass secrets to them |
| Backup | `allowBackup="false"`, or exclude sensitive files in both `dataExtractionRules` and `fullBackupContent` |

## iOS

| Problem | Fix |
|---|---|
| Tokens in `UserDefaults` or files | Keychain, with the strictest accessibility class that still works, usually "when unlocked, this device only" |
| ATS off | Remove `NSAllowsArbitraryLoads`. Fix the host, or make an exception for that host only |
| Fingerprint result trusted | Store the secret in the Keychain behind an access control that needs biometrics |
| Custom URL scheme used for sign-in | Universal Links, or the system's web authentication session with PKCE |

## Flutter and React Native

| Problem | Fix |
|---|---|
| Tokens in `shared_preferences` or `AsyncStorage` | A secure-storage plugin backed by the Keychain and Keystore. Check how well it is maintained |
| Secrets in `--dart-define`, `.env` or the JavaScript bundle | They ship inside the app. Move them to a server |
| `badCertificateCallback` returning true | Remove it. Trust a development certificate on the test device instead |

## After any fix

Build the release version, run the tests, try the changed screen once, then rescan. For a storage or encryption change, also test upgrading from the previous version with real saved data.
