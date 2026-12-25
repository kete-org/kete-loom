---
name: exposure-audit
description: Check a packaged build for source maps, credentials, key files, debug symbols, developer paths and open Electron fuses before you ship it.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: security
  kete-loom/risk: read-only
  kete-loom/argument-hint: "<build file or folder>"
  kete-loom/owner: "Kete-org"
---

Report what the packaged build below gives away to anyone who downloads it. Don't change files and don't run the build.

If nothing is named, look for the project's release output (`dist/`, `out/`, `release/`, `build/outputs/`), say which one you found, and use it. If there is none, ask for it and stop.

If the `release-exposure-audit` skill is available, follow it. Otherwise:

1. List the package's contents. Unpack archives into a new temporary folder.
2. Look for: `.map` files and inline source maps (does `sourcesContent` hold your own source?), `.env`, `.npmrc`, key and keystore files, provider key prefixes and private key blocks, `.pdb`, `.dSYM` and `.debug` files, `/Users/…`, `/home/…` and `C:\Users\…` paths in programs.
3. Show credentials by kind and location only, never the value. Say to revoke any real one that has already shipped.
4. Report:

```
## Release exposure: <artifact>
| Severity | What | Where | Fix |
Could not read or not checked: ...
```

Never call the build secure; say what was read.

Build: $ARGUMENTS
