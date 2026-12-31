# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Add user-visible changes under the `[Unreleased]` heading below as you work.
On the next `npm run release:*`, `increment_version.js` promotes `[Unreleased]`
to a dated `[X.Y.Z]` section and inserts a fresh empty `[Unreleased]` above it
along with the comparison links — do not edit the heading or the links by hand.

## [Unreleased]

### Added

- Drive a PadLocker pad from the staff interface: unsecure items on checkout, secure them on check-in, and read items and patron cards from the pad.
- Plugin settings, imported from the earlier system preferences.
- English and French interface.
- Supports Koha 25.11 and 26.05. On 26.11 and later it warns and does nothing.

[Unreleased]: https://github.com/openfifth/koha-plugin-padlocker/compare/v1.0.0...HEAD
