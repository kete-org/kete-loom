---
name: guard-factory-remote
description: During a software-factory run, stops the shell commands a person has to do: pushing to or merging into the default branch, merging pull requests, deploying and publishing. Does nothing when no run is active.
license: MIT
metadata:
  kete-loom/version: "0.1.0"
  kete-loom/category: security
  kete-loom/risk: read-only
  kete-loom/event: "pre-shell"
  kete-loom/owner: "Kete-org"
---

# Guard factory remote

Runs before every shell command. While a run of the `software-factory` skill is running or paused in the repository, it blocks:

- pushes to the default branch, and every push when the signed contract says `push: no`
- merging the run into the default branch, on this machine or through a pull request (`gh`, `glab`, `az`)
- common deploy and publish commands, such as `vercel --prod`, `terraform apply`, `kubectl apply` and `npm publish`

When the user decides to merge or deploy, end the run first with `factory.js stop`.

This is a seatbelt, not enforcement: it reads the command text, so a script or unusual quoting gets past it. **Protect the default branch on your Git host**, and don't give an agent production credentials.
