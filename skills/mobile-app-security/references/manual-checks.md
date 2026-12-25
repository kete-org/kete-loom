# Checks the scanners don't do

Each group names its area in OWASP MASVS 2, the standard for mobile app security. MobSF prints older `MSTG-...` ids; use the group names in reports. Do every group that applies and record "nothing found, searched for ..." where that's the result.

Searches are starting points. Adapt them to the language, run them on source, and on decompiled code if that is all there is.

## Payments and mobile money (do first if it applies)

- A provider's **secret** key in the app, its config or its assets (`sk_live`, `sk_test`, client secrets, M-Pesa or MoMo API credentials). It belongs on a server only.
- The amount, currency, plan or account number decided on the phone and trusted by the server.
- "Paid" shown or goods released from the phone's own callback, with no server check with the provider.
- Balances, PINs or one-time codes in logs, analytics, notifications or the clipboard.
- A payment link or deep link that fills in the recipient with no clear confirmation screen.

## MASVS-STORAGE

- Passwords, tokens or personal data in plain preferences, files or databases.
  Search: `(putString|setItem|setString)\([^)]*(pass|pin|token|secret)`, `UserDefaults`, `AsyncStorage`, `Hive`, `shared_preferences`
- A login inside a web address: `://[^/\s:@"<]+:[^/\s@"<]+@`, in code **and** resource files.
- Tokens and passwords written in the code. Search: `(token|secret|passw(or)?d|api_?key)"?\s*[,:=]\s*"[^"]{6,}"`
- Values hidden with encoding instead of protection: `(Base64\.decode|atob|fromBase64)`. Decode short ones: a PIN in base64 is a PIN in the open.
- What the app switcher, keyboard cache, crash reports and backups keep.

## MASVS-CRYPTO

- Where each key comes from. A key in the code, or made from the device id, protects nothing. Look for the platform key store.
- The same IV or nonce used twice with one key.

## MASVS-AUTH

- A PIN or password compared **on the phone**, including in native code: `System.loadLibrary`, `external fun`, `dlopen`. Whoever holds the phone can read or skip it.
- Fingerprint or face unlock that only returns yes or no, instead of releasing a key.
- Whether the server checks who owns each record. You can't see this from the app: list it as not checked, or test it with permission.

## MASVS-NETWORK

- Certificate checks turned off in any library: `TrustManager`, `HostnameVerifier`, `badCertificateCallback`, `rejectUnauthorized`, `didReceive challenge`.
- Test and staging addresses in the release.

## MASVS-PLATFORM

- For every exported screen, service, receiver, provider and deep link: write down what a hostile app can send and what it gets back.
- `addJavascriptInterface`, `WKScriptMessageHandler`, React Native `WebView` `onMessage`: which pages can reach them.

## MASVS-CODE

- Code loaded from outside the app: `DexClassLoader`, `createPackageContext`, `loadClass`, script updates without a signature check. Anyone who controls the file or the other package runs code as your app.
- Outdated libraries with known holes: `dependency-audit` if installed.
- Flutter: read the Dart. Hybrid apps: read the bundled JavaScript.

## MASVS-RESILIENCE and MASVS-PRIVACY

- Resilience: only for apps with a reason (see "Missing protections" in the triage guide).
- Privacy: each permission and tracker has a feature that needs it, and the store's privacy form matches what the code sends.
