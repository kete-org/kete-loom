# What to do with each kind of target

Read the one section `triage.js` named. Commands only read the file unless a line says otherwise. Quote paths, and extract into a new empty folder, never next to the target.

## native

ELF, PE, Mach-O and static libraries.

1. Header, sections, libraries: `readelf -hSd`, `objdump -p`, `otool -hlL`. A universal Mach-O holds one program per processor; choose one and say which.
2. Imports show what it can ask the system for. A tiny import list with high entropy means packing.
3. Strings with offsets: `strings -a -t x`, and again with `-e l` for UTF-16 on Windows programs.
4. Language: Go keeps function names and modules (`go version -m`). Rust and C++ names need demangling (`c++filt`, `rustfilt`). Objective-C and Swift keep class and method names.
5. Decompile the few functions the question needs in Ghidra, Rizin (`aaa`, `pdf`; `pdg` needs the rz-ghidra plugin) or IDA. Rename as you learn; names you invent are *inferred*.
6. Decompilers get types, signedness, structure layouts and `switch` ranges wrong. Check the assembly for anything a finding rests on.
7. Don't use `ldd` on an untrusted ELF: it can run the program. Use `readelf -d`.

Hardening of your own build: `checksec`, `codesign -dv --entitlements -`, or `release-exposure-audit`.

## JavaScript and Electron

1. The app is in `resources/app.asar` (or an `app/` folder). `npx @electron/asar list <file>`; `extract` into an empty folder. Files marked unpacked sit in `app.asar.unpacked`.
2. Start at `package.json` `main`, then the preload scripts, then the renderer. Map the channels: `ipcMain.handle/on`, `ipcRenderer.invoke/send`, `contextBridge.exposeInMainWorld`.
3. Look for a source map, beside the file or inline, before reading minified code.
4. Format it (`prettier`); split bundles at the module table (`__webpack_require__`, `System.register`). Search for strings users see and for URL paths; minifiers don't rename those.
5. `process.env.X`, feature flags and dead branches show what *can* run, not what does.
6. Never `npm install` inside an extracted app: install scripts would run its code.

## Android

1. `aapt2 dump badging`, `apkanalyzer manifest print`: package, permissions, exported components, `debuggable`, `networkSecurityConfig`. `apksigner verify --print-certs` for the signer.
2. `jadx -d <new folder> app.apk` for Java, `apktool d` for resources and smali. When jadx fails on a method, read the smali.
3. R8 shortens names. Anchor on what survives: Android API calls, strings, resource IDs, manifest classes. With `mapping.txt`, use `retrace`, after checking it belongs to this build.
4. `native` methods live in `lib/<abi>/*.so`: exported `Java_...` functions, or `RegisterNatives` in `JNI_OnLoad`.
5. React Native: `assets/index.android.bundle` (Hermes bytecode needs `hermes-dec`). Flutter: `libapp.so` is a Dart snapshot. Unity: `global-metadata.dat` with `libil2cpp.so`.
6. Reflection and code loaded at run time are invisible here. List them as open questions.

## Apple

1. An IPA is a zip with `Payload/<App>.app`. Read `Info.plist` (`plutil -p`), entitlements, URL schemes and privacy strings.
2. App Store programs are encrypted (`cryptid 1` in `otool -l`): code sections are unreadable, while resources and headers are fine. Do not decrypt them; ask for a development build.
3. `class-dump` or `dsdump` for Objective-C, `swift demangle` for Swift, `assetutil -I` for `Assets.car`.

## .NET

1. `ilspycmd -p -o <new folder> <assembly>` gives a project close to the source. Names usually survive unless obfuscated.
2. Single-file programs bundle their assemblies: extract with `ilspycmd --dump-package -o <new folder>` first. ReadyToRun still has IL. NativeAOT does not: treat it as native.
3. List embedded resources; never deserialise them.

## JVM

1. `javap -c -p -v` for the truth, `cfr`, Vineflower or `jadx` for reading. Compare two decompilers when a body looks odd.
2. Look in `META-INF/` (manifest, services, Maven coordinates), Spring `application.*`, and nested JARs in `BOOT-INF/lib`.

## WebAssembly

`wasm-objdump -x` for imports and exports, `wasm-decompile` or `wasm2wat` for bodies, then the JavaScript glue that supplies the imports. The `name` and `producers` sections show the language.

## firmware

1. `binwalk` for a map; extract into an empty folder on a disposable machine, since extractors have had path-traversal bugs of their own. High entropy all the way through usually means encrypted.
2. Then treat the file system as many small targets: start-up scripts, web server and CGI programs, configuration, keys (location only), versions of known components.
3. Raw code with no header needs the processor, load address and byte order. Get these from the chip's datasheet or the vector table; guessing them gives a decompilation that looks plausible and is wrong.

## unknown formats

Also for protocols and save files.

1. Compare the first bytes with published signatures. Record the byte order as a hypothesis.
2. **Get several samples that differ in one known way.** One file proves nothing. Best is to make them: save, change one value, save again, then `cmp -l a b`.
3. Look for lengths, offsets and counts (values that match the file size or a repeat), text encoding, alignment padding, and checksums near the start or end. Test a checksum by recomputing it over every sample.
4. Write the layout as a parser that fails loudly, and run it over *every* sample. Fields you can't explain stay `unknown_0x1c`; never give them a hopeful name.
5. Prove it by round trip: parse, write, compare bytes. A Kaitai Struct file makes a good deliverable.
6. For a protocol, work from captures of your own traffic; see `http-traffic-analysis` for HTTP.

## suspicious files

1. Work on a copy in an isolated analysis VM. Keep it in a password-protected archive so nothing opens it by accident.
2. Look up the **hash** in public services first. Uploading the file publishes it, and a targeted sample tells the attacker they were found: ask before uploading.
3. Static only by default. Report capabilities (persistence, network, credential access), indicators (hashes, domains, paths, written `hxxp://` and `example[.]com`) and a YARA rule tested against clean files.
4. Don't contact its servers, and don't restore broken or removed functions.
