# Generators and what they leave out

Read this before choosing a tool. "Tested" means run while writing this skill (December 2026) on small sample projects. Run `sbom-check` whichever you pick: options and defaults change.

## Built into the package manager

| Ecosystem | Command | Notes |
|---|---|---|
| npm | `npm sbom --package-lock-only --sbom-format cyclonedx` | Tested, npm 10.9. Includes hashes, licences and dev packages. Without `--package-lock-only` it reads `node_modules` and fails if that is missing. |
| pnpm 11+ | `pnpm sbom --sbom-format cyclonedx --lockfile-only` | Tested, pnpm 12.5. Complete, but no hashes or licences with `--lockfile-only`. |
| uv | `uv export --format cyclonedx1.5 --locked -o sbom.cdx.json` | Tested. Complete, but no hashes or licences. |
| Cargo | `cargo cyclonedx` | Not tested. Needs the `cargo-cyclonedx` plugin; ask before installing. |

`npm sbom` also takes `--omit dev` and `--sbom-format spdx`.

## General tools

| Tool | Command | Notes |
|---|---|---|
| Trivy, folder | `trivy fs --include-dev-deps --format cyclonedx --output sbom.cdx.json .` | Tested, 0.76. See the gaps below. |
| Trivy, image | `trivy image --format cyclonedx --output image.cdx.json <image@sha256:...>` | Not tested here. |
| Syft | `syft <folder or image> -o cyclonedx-json=sbom.cdx.json` | Not tested here. |

Gaps seen in Trivy 0.76:

- No lockfile: an SBOM with **no packages**, exit code 0.
- Without `--include-dev-deps`: dev packages are left out with no message (69 of 138 in the npm sample).
- `requirements.txt` lines without `==` are dropped, and so are the packages the listed ones bring in.
- `uv.lock`: a package used only on Windows (`colorama`) was missing.
- No hashes from lockfiles, so two of its SBOMs can't show changed contents. `lock-diff` can.

Older `requirements.txt` projects: compile a full list first (`uv pip compile --generate-hashes`, or `pip-compile --generate-hashes`).

## Containers

- Describe the image by digest, not tag; a tag can move.
- Make one SBOM for the image and one from the lockfile. Image scanners read installed packages and can miss code that was bundled or minified into one file.

## Monorepos

One SBOM per thing you ship, not one for the repository: "which product has this package?" must have an answer. `npm sbom --workspace <name>`, or run the tool in each deployable folder. A workspace SBOM lists fewer packages than the shared lockfile, so `sbom-check --lock` will show the rest as missing. Say that is why, and check the whole-repository SBOM as well.
