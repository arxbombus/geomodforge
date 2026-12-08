---

type: Plan
title: Geo ModForge CLI
description: Built author and player command routing, ownership and gate placement.
status: stable

---

# Geo ModForge CLI

Gate A wires the built `geomodforge` command to authoring and installer operations and verifies it through external examples. CLI owns argument parsing, reporting, streams and exit status. Authoring owns project resolution, native-folder build and paired development through one compiler. Installer owns install, status, known-original restore and overwrite classification. The native manager owns mod activation and native consent.

At Gate B, release assembly uses the automatically regenerated and reviewed bindings pack to produce the release image for the supported build. Status identifies an unknown build that runs unmodded pending a matching framework release. Gate F qualifies the packaged player command and the distribution flow on a clean profile without author tools. See the [implementation sequence](implementation-sequence.md) for acceptance evidence. Windows qualification comes later behind the platform seam.
