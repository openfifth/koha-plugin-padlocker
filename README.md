# Koha Plugin Auto Release Template

This template provides an automated release process for Koha plugins, based on the Bywater Solutions auto-release workflow.

## Features

- Automated version management
- Automated CHANGELOG promotion (`[Unreleased]` → dated version section)
- GitHub Actions workflow for testing and releasing
- Automated KPZ file creation
- Support for multiple Koha versions (main, stable, oldstable)
- Automated GitHub releases

## Getting started

Use this repository as a template (or clone it) to start a new Koha
plugin. See `DEVELOPMENT.md` for the full setup, version management, and
release workflow.

## Licence

This template, and every plugin created from it, is licensed under the
**GNU Affero General Public License v3.0 or later** (`AGPL-3.0-or-later`).
The full text is in `LICENSE`.

AGPL-3.0 is compatible with Koha's GPL-3.0-or-later licence (AGPL-3.0 §13),
but also requires that anyone running a modified version as a network service
offers their users the corresponding source.

When starting a new plugin from this template:

- Keep `LICENSE` and the SPDX/copyright header at the top of each `.pm` file.
- Keep the `license` and `license_url` keys in `$metadata`, and the licence
  note in `description`. Koha's plugin management screen does not render a
  licence field, so the description is where users will see it.
- Update the copyright year/holder if it is not Open Fifth.
- If the plugin is a fork or embeds third-party code, retain the upstream
  licence and attributions instead.
