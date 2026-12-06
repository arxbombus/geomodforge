---

type: Reference
title: Documentation catalog
description: OKF types, lifecycle and evidence conventions for this documentation bundle.
sources:

- id: okf
  resource: https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md

---

# Documentation catalog

`docs/` is the OKF bundle. Its root index declares OKF 0.2. Use kebab-case Markdown filenames, short directory indexes for navigation and ordinary Markdown links for relationships. Each concept has YAML frontmatter with a `type`, a title, and a one-sentence description. Copy the description into the index when linking the concept.

| Type        | Use here                                                            |
| ----------- | ------------------------------------------------------------------- |
| `Plan`      | A design, implementation sequence, or proposed interface.           |
| `Reference` | Established conventions or scoped observations someone can look up. |

`status: draft` indicates a proposal still open to design review. `status: stable` indicates a ready-to-read record. A ready-to-read record can contain explicitly scoped observations from an experiment. Approval, implementation, and verification each need their own evidence in the body. Use standard metadata fields and identify the relevant build or source beside claims that can drift. Write one line per Markdown paragraph or list item. See the [OKF specification](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md).

Project-wide code conventions live in [Project conventions](project-conventions.md). Historical scratch evidence lives in [Prototype evidence](plan/prototype-evidence.md).
