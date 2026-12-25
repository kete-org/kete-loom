# Casebook format

One JSON file per question or target. `scripts/casebook.js check` validates it.

```json
{
  "target": {
    "name": "sensor-sync 2.4.1",
    "sha256": "<64 hex characters from triage.js>",
    "authority": "Our own product; the source of this release was lost",
    "purpose": "Recover the upload format for the rebuild",
    "may_run": false
  },
  "evidence": [
    {
      "id": "E1",
      "source": "static",
      "where": "sensor-sync, function at 0x401a20",
      "what": "Multiplies the header's third 16-bit word by 12 before allocating",
      "how": "Ghidra 11.3, decompiled; checked against the assembly",
      "coverage": "partial"
    }
  ],
  "findings": [
    { "claim": "Each record is 12 bytes", "confidence": "derived", "evidence": ["E1"] }
  ],
  "unknowns": [
    { "question": "Is the last 4-byte field a timestamp?", "settle": "Two files saved a known time apart" }
  ]
}
```

| Field | Rule |
|---|---|
| `target.sha256` | Required for a single file. For a website, device or service, give `version` instead (a date and URL will do) |
| `target.may_run` | `true` only after the user agreed to run it. `runtime` evidence is refused without it |
| `evidence.source` | `static` (the bytes), `runtime` (a run you controlled), `capture` (a recording such as a HAR or crash dump), `document` (a manual or public specification) |
| `evidence.how` | Enough for someone else to see the same thing: tool, version, command or address |
| `evidence.coverage` | `complete` only when every place the answer could be was read. Say in `where` what that was |
| `finding.confidence` | `observed`, `derived` or `inferred` |
| `finding.absence` | `true` for "it does not…". Needs complete evidence. Negative wording ("never", "not", "no") must set it to `true` or `false` |
| `finding.runtime` | `true` for what it does when run. Needs `runtime` or `capture` evidence, unless marked `inferred`. Nothing detects a missing label |
| `finding.against`, `resolution` | Evidence that disagrees, and why the finding still stands |

The checker can't tell whether evidence is true or a claim follows from it. A person or the `binary-analyst` agent, starting from `how`, can.

Keep credentials, personal data and long code excerpts out: write "API key at main.js:1:20433", not the key.
