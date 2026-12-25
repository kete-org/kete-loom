# Running a target

Read this before any step that executes the target, attaches to it, or sends it input.

## Plan it on one screen, then ask

```
Question this run answers: <one>
Why reading can't answer it: <...>
What runs: <exact command and input>
Where: <disposable VM or container, snapshot name>
Network: none | recorded to a fake server | <named hosts, and why>
Limits: <seconds, memory, disk>
Watching: <files, processes, calls, traffic>
I expect: <prediction>
```

Wait for a yes to this plan. A yes to one run is not a yes to the next.

## Where

| Target | Smallest acceptable place |
|---|---|
| The user's own program | A temporary user or container, on copies of real data |
| Third-party software from a known publisher | A disposable VM or container with no credentials, no shared folders and no network by default |
| Anything suspicious | An isolated analysis VM, no route to your network, snapshot taken before and restored after. **Never the user's machine, and never a plain container**: it shares the host's kernel |
| A phone app | An emulator or a spare device with test accounts |

If no such place exists, don't run it. Say what stays unknown.

## Watching

- System calls: `strace -f` on Linux, Process Monitor on Windows. macOS tracing needs elevated rights: ask.
- Traffic: a proxy you own, in the test environment only. Certificate pinning on someone else's service is an access control; don't bypass it without the owner's permission.
- Values inside: a debugger or Frida. Both can change memory and behaviour, so note that the run was instrumented.
- Change one input at a time, and repeat each run. Behaviour seen once is an anecdote.

## Afterwards

Stop only the processes you started, restore the snapshot, and record: command, input, environment, exit status, what you saw, and what the setup could have missed (code that waits, detects a VM, or needs the network).
