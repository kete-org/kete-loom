# Sign, verify and automate

Read this for step 5, or when adding the checks to CI.

## Check every pull request

```yaml
name: Dependencies
on: pull_request
permissions:
  contents: read
jobs:
  dependencies:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<commit sha> # vX.Y.Z
        with:
          fetch-depth: 0
      - uses: kete-org/kete-loom/actions/check-dependencies@<commit sha> # vX.Y.Z
```

It finds every lockfile, runs `lock-diff` on each, stops if one was deleted, and runs `action-check` on the workflows. Options, all optional: `lockfiles`, `min-age`, `private`, `allow` (one per line), `actions: false`, and `base`, which is needed outside pull requests.

- Pin both to a full commit, including this one. Look the commits up now.
- **Private packages:** set `private` before the first run, or their names may be sent to public services.
- Don't install packages in this job, and give it no secrets. Make it a required check, or it only gives advice.
- Other jobs in the same pull request may install the package before this one finishes. Have them wait (`needs:`), or install with scripts off.
- To accept a reviewed version, add it to `allow` in the same pull request, so reviewers see it. Remove it after the merge.
- Packages that come from a private registry or a proxy such as Artifactory are only listed. They get no malware, age or hash check, so rely on the proxy's own scanning.
- A pull request can edit the workflow too. Ask for an owner's review of `.github/` (CODEOWNERS), and of the scripts too if they are copied into the project.
- Dependabot and Renovate: set their waiting time to at least `min-age`. Dependabot's security updates skip that wait, so expect to review those.
- Not on GitHub, or no outside actions allowed: copy the skill's whole `scripts/` folder and run `lock-diff.js` once per lockfile.

## Recheck past releases

Most reports come after a package shipped. Once a week, look up every stored SBOM again:

```
node scripts/sbom-check.js <old release>.cdx.json --lookup
```

It fails if a package is now reported as malicious. Kete Loom's own [workflow](https://github.com/kete-org/kete-loom/blob/main/.github/workflows/recheck-releases.yml) and [script](https://github.com/kete-org/kete-loom/blob/main/scripts/recheck-releases.sh) do this for the last 20 GitHub releases and open an issue. Copy them if the project attaches its SBOMs to releases. A public issue tells everyone at once: for a private or sensitive product, notify the team another way.

## Signing

Sign after the last change to the SBOM; any edit breaks the signature.

## GitHub attestation

The simplest choice for a public repository built by GitHub Actions. Private repositories need GitHub Enterprise Cloud. The SBOM can be at most 16 MB. Use `actions/attest`; `actions/attest-sbom` is deprecated.

```yaml
name: Release SBOM
on:
  push:
    tags: ['v*']
permissions:
  contents: read
jobs:
  sbom:
    runs-on: ubuntu-latest
    permissions:
      contents: write        # create the release
      id-token: write        # sign as this workflow
      attestations: write
    env:
      GH_TOKEN: ${{ github.token }}
    steps:
      - uses: actions/checkout@<commit sha> # vX.Y.Z
        with:
          fetch-depth: 0
      - run: node scripts/lock-diff.js --lock package-lock.json --base "$(git describe --tags --abbrev=0 HEAD^)" --lookup
      - run: npm ci --ignore-scripts
      - run: npm run build && npm pack --ignore-scripts --pack-destination out
      - run: npm sbom --package-lock-only --sbom-format cyclonedx > sbom.cdx.json
      - run: node scripts/sbom-check.js sbom.cdx.json --lock package-lock.json
      - run: osv-scanner scan source -L sbom.cdx.json
      - uses: actions/attest@<commit sha> # v4
        with:
          subject-path: out/*.tgz
          sbom-path: sbom.cdx.json
      - run: gh release create "$GITHUB_REF_NAME" --verify-tag --draft out/*.tgz sbom.cdx.json
```

Before you hand it over:

- Replace each `<commit sha>` with the full commit of the current release, looked up now. Tags can be moved to malicious code.
- Install `osv-scanner` at a fixed version with a checksum check.
- `git describe` finds the last tag before this one. A project's first release has none: leave that step out once.
- If the project creates its release elsewhere, end with `gh release upload`.
- Known problems nobody can fix yet will fail the scan. Record each in `osv-scanner.toml` with a reason and an `ignoreUntil` date; don't remove the step.

Verify, as a customer would:

```
gh attestation verify <file> --repo <owner>/<repo> \
  --signer-workflow <owner>/<repo>/.github/workflows/<file>.yml \
  --predicate-type https://cyclonedx.org/bom
```

For SPDX 2.3 the type is `https://spdx.dev/Document/v2.3`. Without `--predicate-type`, the command looks for build provenance instead and doesn't check the SBOM.

## Cosign

For other CI systems, private projects and container images. Tested with Cosign 3.1.

Default (keyless) signing records the signer's identity, often an email address, in a **public, permanent** log. Get a yes first. For a private project use a key and an empty signing configuration, which sends nothing:

```
cosign signing-config create --out signing.json
cosign attest-blob --key cosign.key --signing-config signing.json \
  --type cyclonedx --predicate sbom.cdx.json --bundle app.sbom.sigstore.json app.tgz
cosign verify-blob-attestation --key cosign.pub --type cyclonedx \
  --bundle app.sbom.sigstore.json --insecure-ignore-tlog app.tgz
```

`--insecure-ignore-tlog` is needed because nothing was logged; the signature is still checked. The cost is no public record of when it was signed.

- The user creates and keeps the key. Never print it, commit it or put its password on the command line.
- Container images: `cosign attest --type cyclonedx --predicate image.cdx.json <image@sha256:...>` writes to the registry, so ask first.

Prove that verification works by running it on a changed copy of the file. It must fail.
