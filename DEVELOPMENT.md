# Development

Setup, tests, version management and releases. The layout and release tooling
come from `koha-plugin-template`.

## Prerequisites

- Node.js and npm (for local development and version management)

## Setup

```bash
npm ci
```

## Tests

- Perl (`t/*.t`) needs a Koha with this plugin's directory in its plugin path,
  for example koha-testing-docker:

  ```bash
  PERL5LIB=$PERL5LIB:. KOHA_PLUGIN_DIR=. prove t/
  ```

  `t/50-core-markers.t` checks that Koha's pages still have the ids and classes
  the client script relies on. Run it against a new Koha version before
  upgrading.

- Browser client (`t/js/`), against the mock service, with Node 22:

  ```bash
  npm run test:js
  ```

## Mock PadLocker service

```bash
node t/mock/padlocker-service.js --port 21645
curl -d '{"id":"<barcode>","tags":["T1"]}' http://localhost:21645/_mock/place
curl -d '{"id":"<barcode>"}' http://localhost:21645/_mock/remove
curl http://localhost:21645/_mock/state
```

A patron card is placed with `"type":"Person"` and the card number as `id`.
`/_mock/fail` takes `{"path":"/GetItems","mode":"error"}` (or `hang`,
`garbage`, `null`). Set the plugin's service URL to `http://localhost:21645`.

## Usage

### Version Management

The template includes a version management system that automatically increments versions. To update the version:

```bash
# For a patch version bump (1.0.0 -> 1.0.1)
npm run version:patch

# For a minor version bump (1.0.0 -> 1.1.0)
npm run version:minor

# For a major version bump (1.0.0 -> 2.0.0)
npm run version:major
```

This will:
1. Increment the version number
2. Update both version and previous_version in package.json
3. Update the version in your plugin's .pm file
4. Promote the `[Unreleased]` section in `CHANGELOG.md` to a dated `[X.Y.Z]` section, insert a fresh empty `[Unreleased]` heading, and refresh the comparison links (skipped if `CHANGELOG.md` does not exist)

### Creating Releases

To create a release:

```bash
# For a patch release
npm run release:patch

# For a minor release
npm run release:minor

# For a major release
npm run release:major
```

Before touching any files, the script checks that you're on `main`, the
working tree is clean, and local `main` is up to date with `origin/main` —
it aborts before bumping anything if any of those isn't true, so a failed
push never leaves a stray local commit/tag behind.

This will then:
1. Bump the version
2. Create a git commit
3. Create a git tag
4. Push to GitHub

The GitHub Actions workflow will then:
1. Run tests against multiple Koha versions
2. Create a KPZ file for your plugin
3. Create a GitHub release with the KPZ file and CHANGELOG.md

### Perl dependencies

If the plugin needs CPAN modules that are not part of a stock Koha install, list them in a `cpanfile` at the repository root (`requires 'Some::Module';`). The CI workflow installs it with `cpanm --installdeps` before running the tests.

### Testing

The workflow runs the Perl tests against these Koha versions:
- main (development)
- stable (current stable release)
- oldstable (previous stable release)

- 25.11 (the oldest supported release)

Tests are run using koha-testing-docker in the GitHub Actions environment. The
browser client's tests run in their own job.

## Template conventions

Enforced by `t/19-template-conventions.t`; `t/18-configure-csrf.t` covers the request-method rules below.

- **Use core's wrapper.** Each template sets `[% SET method = 'tool' %]` (or `'report'`, or `'configure'` for Administration) and `[% SET plugin_title = t("...") %]` (after `[% PROCESS 'i18n.inc' %]`), then wraps its content in `[% WRAPPER 'wrapper-staff-tool-plugin.inc' %]`. The wrapper supplies the page title, breadcrumbs and sidebar menu. Do not hand-build the page skeleton (`doc-head-open.inc`, `header.inc`, `intranet-bottom.inc`, menu includes...) and do not define `jsinclude` (the wrapper defines its own).
- **State changes are POST only.** Koha's CSRF protection covers POST, not GET. Forms that change anything use `method="post"` with an explicit `action="/cgi-bin/koha/plugins/run.pl"`, `[% INCLUDE 'csrf-token.inc' %]`, hidden `class` and `method` fields (output with `| html`) and a hidden `op` starting `cud-` (e.g. `cud-save`). In the plugin, only act when `$cgi->request_method eq 'POST'` and `scalar($cgi->param('op'))` is the expected `cud-` value; anything else just renders the form. Never use a `save=1`-style flag.
- **Read parameters with `scalar`.** `$cgi->param('x')` inside a hash or list is evaluated in list context, so a request repeating the parameter can inject extra keys (CGI warns about this). Write `scalar $cgi->param('x')`.
- **Escape output.** Use `| html` for text and `| uri` in URLs.
- **Content-Security-Policy.** Koha can enforce a CSP that requires a nonce on inline scripts and styles. Add `[% USE Koha %]` and `nonce="[% Koha.CSPNonce | $raw %]"` to every inline `<script>` and `<style>`, and use no inline event handlers (`onclick=` etc.): attach handlers from the script.
- **Scripts load after jQuery.** The wrapper loads jQuery and Koha's scripts at the bottom of the page.
- **Minimum Koha version** is 25.11.00 (`$MINIMUM_VERSION`).

## Customization

You can customize the workflow by:

1. Modifying the test matrix in `.github/workflows/main.yml`
2. Adding additional test steps
3. Customizing the release process
4. Modifying the version increment logic in `increment_version.js`

## Maintenance

The `release` job pins `bywatersolutions/github-action-koha-plugin-create-kpz`
to a specific tagged release (currently `@v3`) rather than a floating branch,
so a release build only picks up a new version of that action when you
deliberately bump the pin. Check
[its releases](https://github.com/bywatersolutions/github-action-koha-plugin-create-kpz/releases)
occasionally and update the `uses:` line in `.github/workflows/main.yml` when
a new major version ships.

## PadLocker: how `intranet_js` sees the request

Koha calls `intranet_js` with no request object, so the plugin builds its own
with `CGI->new`. Checked under Plack on Koha 25.11: on a checkin POST it sees
`REQUEST_METHOD`, a `SCRIPT_NAME` ending `/circ/returns.pl` (it starts
`/intranet` under Plack, `/cgi-bin/koha` under CGI) and the posted `barcode`
and `op`.
