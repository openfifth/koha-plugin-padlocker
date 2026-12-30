# Development

Setup, version management, and release workflow for plugins built from
this template. For what the template provides, see `README.md`.

## Prerequisites

- Node.js and npm (for local development and version management)

## Setup

1. Clone this repository
2. Update the plugin metadata in your .pm file:
   ```perl
   our $metadata = {
       name            => 'Your Plugin Name',
       author          => 'Your Name',
       description     => 'Description of your plugin',
       date_authored   => 'YYYY-MM-DD',
       date_updated    => 'YYYY-MM-DD',
       minimum_version => $MINIMUM_VERSION,
       maximum_version => undef,
       version         => $VERSION,
   };
   ```
3. Update the `package.json` file with your plugin's information:
   ```json
   {
       "plugin": {
           "module": "Koha::Plugin::Com::YourOrg::YourPlugin",
           "pm_path": "Koha/Plugin/Com/YourOrg/YourPlugin.pm"
       },
       "version": "1.0.0",
       "previous_version": "0.0.0"
   }
   ```
4. Update the placeholder repository URL in `CHANGELOG.md` (the `[Unreleased]` link at the bottom currently points at `YOUR_ORG/YOUR_REPO`)
5. Install dependencies:
   ```bash
   npm install
   ```

   The template ships with an empty `package.json`/`package-lock.json` (no
   dependencies) — that's expected, since most plugins add their own tooling
   later. CI installs with `npm ci`, which requires the lockfile to stay in
   sync with `package.json`; whenever you add a dependency, run
   `npm install <pkg>` (not just edit `package.json` by hand) so
   `package-lock.json` is regenerated and committed alongside it.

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

The workflow runs tests against three Koha versions:
- main (development)
- stable (current stable release)
- oldstable (previous stable release)

Tests are run using koha-testing-docker in the GitHub Actions environment.

## Template conventions

Enforced by `t/19-template-conventions.t`; `t/18-configure-csrf.t` covers the request-method rules below.

- **Use core's wrapper.** Each template sets `[% SET method = 'tool' %]` (or `'report'`, or `'configure'` for Administration) and `[% SET plugin_title = t("...") %]` (after `[% PROCESS 'i18n.inc' %]`), then wraps its content in `[% WRAPPER 'wrapper-staff-tool-plugin.inc' %]`. The wrapper supplies the page title, breadcrumbs and sidebar menu. Do not hand-build the page skeleton (`doc-head-open.inc`, `header.inc`, `intranet-bottom.inc`, menu includes...) and do not define `jsinclude` (the wrapper defines its own).
- **State changes are POST only.** Koha's CSRF protection covers POST, not GET. Forms that change anything use `method="post"` with an explicit `action="/cgi-bin/koha/plugins/run.pl"`, `[% INCLUDE 'csrf-token.inc' %]`, hidden `class` and `method` fields (output with `| html`) and a hidden `op` starting `cud-` (e.g. `cud-save`). In the plugin, only act when `$cgi->request_method eq 'POST'` and `scalar($cgi->param('op'))` is the expected `cud-` value; anything else just renders the form. Never use a `save=1`-style flag.
- **Read parameters with `scalar`.** `$cgi->param('x')` inside a hash or list is evaluated in list context, so a request repeating the parameter can inject extra keys (CGI warns about this). Write `scalar $cgi->param('x')`.
- **Escape output.** Use `| html` for text and `| uri` in URLs.
- **Content-Security-Policy.** Koha can enforce a CSP that requires a nonce on inline scripts and styles. Add `[% USE Koha %]` and `nonce="[% Koha.CSPNonce | $raw %]"` to every inline `<script>` and `<style>`, and use no inline event handlers (`onclick=` etc.): attach handlers from the script.
- **Scripts load after jQuery.** The wrapper loads jQuery and Koha's scripts at the bottom of the page, so an inline script runs before jQuery exists. Wait for `DOMContentLoaded`, load any extra libraries (select2, DataTables) with a small `loadScript()` using URLs from `Asset.js("...").match('src="([^"]+)"').0`, then run your code. `templates/tool.tt` has a working example.
- **Minimum Koha version** is 25.05.00 (`$MINIMUM_VERSION`): `csrf-token.inc` needs 24.05+, and 25.05 is the oldest supported release.

## Permissions

A plugin can restrict one of its methods to selected staff by adding a permission under Koha's `plugins` flag. The template shows how in `PluginName.pm` (`@PERMISSIONS`, `plugin_name_example`, `intranet_js`) and tests it in `t/20-permissions.t`.

Koha has no official way for a plugin to declare permissions yet (see [bug 36205](https://bugs.koha-community.org/bugzilla3/show_bug.cgi?id=36205)), so this inserts rows into core's `permissions` table. Follow these rules so it keeps working:

- **The code is the method name.** `plugins/run.pl` requires `plugins_<method>` before running a method, so a method `plugin_name_example` is protected by the permission code `plugin_name_example`. Staff without it (and who are not superlibrarians) are refused.
- **Prefix every code with something unique to your plugin.** All plugins share one namespace with each other and with Koha's own plugin permissions (`manage`, `tool`, `report`, `admin`, `configure`, and `acquisitions` from bug 44551). An unprefixed name can collide with a permission Koha adds later. `%RESERVED_PERMISSIONS` stops a plugin claiming a core name.
- **Only remove what you created.** `_add_permissions` records in plugin data which rows it actually inserted (`INSERT IGNORE` leaves an existing row untouched and unrecorded), and `_remove_permissions` deletes only those, and only when no staff member still holds them. Do not `DELETE ... WHERE code = ...` blindly.
- **Re-run on upgrade.** `upgrade` calls `_add_permissions` again so a new version can add permissions; it is idempotent.
- **Labels are best-effort.** Koha shows no label for a permission it does not know, so `intranet_js` sets one in the patron permissions page. It depends on that page's markup (the `#plugins_<code> ~ label` element) and carries the CSP nonce; if the markup changes the checkbox is merely unlabelled. The text is not translatable.
- **Never rename a code once released.** Staff permissions are stored by code, so renaming silently removes access. Add a new code and migrate in `upgrade` instead.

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
