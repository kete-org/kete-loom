# [platform] Board, webhooks, budgets and approvals

Four separate pieces. Each is useful alone.

## 1. A board in the portal

Teams without Jira or Azure Boards want to see a run from a browser. Offer a tracker with the same contract as the others: `list`, `create`, `update` with a revision, `comment` with an id, `comments`. `tests/lib/tracker-contract.js` in Kete Loom is the acceptance test.

- Given the contract suite, when it runs against the portal's adapter, then all of it passes.
- Given a person and the factory changing one story at the same time, when both save, then the second is refused and nothing is lost.

## 2. A label that starts a run

- Given a signed contract with its scope, when someone adds `kete:ready` to a story in that scope, then a run starts, or takes the story up.
- Given a story outside the signed scope, when it gets the label, then nothing is built and the story says why.
- Given the same webhook twice, when both arrive, then one run starts. Signatures are checked on the raw body.

## 3. A budget the gateway enforces

The engine stops claiming work when the budget is spent, but a session that is running goes on. A gateway can stop it.

- Given a run with $20, when its sessions together reach $20, then the next model request is refused with a reason the runner can read.
- Given a host that reports no cost, when it goes through the gateway, then the run still knows what it spent.

## 4. Approvals on the phone

- Given a contract to sign, when I approve it on my phone, then the engine records a signature that no agent could have made, tied to the hash of exactly what I saw.
- Given a parked story, when I pick the suggested answer, then it is ready again.
- Given a contract that changed after the message was sent, when I approve the old one, then it is refused.
