# PadLocker Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Koha 25.11 plugin that drives a PadLocker pad from the staff interface, plus a proposed core checkin hook.

**Architecture:** `after_circ_action` records what must happen for this request; `intranet_js` hands that, the settings and the translated strings to one static client script as JSON; the script talks to the local PadLocker service. A Node mock stands in for the service.

**Tech Stack:** Perl (Koha plugin API), Template Toolkit, plain browser JavaScript, `node:test` + `jsdom`, koha-testing-docker (KTD).

**Spec:** `docs/superpowers/specs/2026-12-30-padlocker-design.md`

## Global Constraints

- Module `Koha::Plugin::Com::OpenFifth::PadLocker`; `$VERSION = '1.0.0'`; `$MINIMUM_VERSION = '25.11.00'`; licence AGPL-3.0-or-later with the template's headers.
- Template repository: `~/Projects/koha/plugins/koha-plugin-template`; follow its `DEVELOPMENT.md` (wrapper template, POST + `csrf-token.inc` + `cud-` op, `scalar $cgi->param`, escaped output, CSP nonce helper).
- No customer name and no third-party ticket numbers in code, commits, docs or the Bugzilla bug.
- No plugin remote, push or release. The only outward action is the Bugzilla submission in Task 8.
- No core changes are needed to run the plugin.
- Never unsecure anything Koha did not just issue or renew. Never show success unless every tag change succeeded.
- Match page state by id or class, never by message text.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`.
- Leave other running KTD instances alone.

## Review Focus

1. The next page loads (a scanner fires) before a security change finishes: the next page warns, naming the barcode (Task 5).
2. The service hangs rather than refusing: requests time out after 5 s, status shows disconnected, the page stays usable (Task 5).
3. A barcode containing `"` or `</script>`: the page is not broken and nothing is injected (Task 3).
4. An item with no tags, several tags, or a malformed `GetItems` reply: a warning, never a success message (Task 5).
5. A card number with spaces or `&`: encoded, matched exactly (Task 6).

## File Map

```
Koha/Plugin/Com/OpenFifth/PadLocker.pm          settings, hooks, data for the client
Koha/Plugin/Com/OpenFifth/PadLocker/
    templates/configure.tt                      settings page
    i18n/en.json, i18n/fr-FR.json               all interface strings
    js/padlocker.js                             client: service, status, events, pad input
    staticapi.json                              route for js/padlocker.js
t/00-load.t 18-configure-csrf.t 19-template-conventions.t   from the template, adapted
t/30-settings.t 31-translations.t 40-circ-events.t 41-intranet-js.t 50-core-markers.t
t/js/helpers.js security.test.js input.test.js mock.test.js
t/mock/padlocker-service.js
README.md DEVELOPMENT.md CHANGELOG.md LICENSE package.json .github/workflows/main.yml
```

---

### Task 1: Scaffold, translations and test instance

**Files:**
- Create: everything the template provides, renamed to the File Map; `i18n/en.json`, `i18n/fr-FR.json`, `t/31-translations.t`
- Drop: the template's tool page, example permission, `intranet_js` labels and `t/20-permissions.t`

**Interfaces:**
- Produces: `$plugin->strings($lang) -> \%strings`: `en.json` overlaid with `i18n/$lang.json`; any `fr*` language uses `fr-FR.json`; unknown or undef language gives English.
- Produces: test commands used by every later task:
  - `PERL_TEST`: `kd shell padlocker_plugin --run 'cd /kohadevbox/plugins/koha-plugin-padlocker && PERL5LIB=$PERL5LIB:. KOHA_PLUGIN_DIR=. prove -v t/'`
  - `JS_TEST`: `npm run test:js`

- [ ] **Step 1: Boot a disposable 25.11 instance**

Run: `kd up padlocker_plugin --track upstream/25.11.x --plugin ~/Projects/koha/plugins/koha-plugin-padlocker`
Expected: "is up". Confirm the plugin mount path inside the container and correct `PERL_TEST` here if it differs.

- [ ] **Step 2: Copy the template and set names, metadata, `package.json` (`plugin.module`, `plugin.pm_path`), changelog and licence.** Add to `package.json`: `"test:js": "node --test t/js/"` and devDependency `jsdom` (`npm install --save-dev jsdom`).

- [ ] **Step 3: Write `t/31-translations.t`**

```perl
is_deeply([sort keys %$fr], [sort keys %$en], 'fr-FR has every key');
is($plugin->strings('fr-CA')->{activate}, 'Activer');
is($plugin->strings('de-DE')->{activate}, 'Activate');
is($plugin->strings(undef)->{activate}, 'Activate');
ok(!(grep { !length } values %$fr), 'no empty strings');
```

- [ ] **Step 4: Run `PERL_TEST`.** Expected: FAIL, `strings` undefined.

- [ ] **Step 5: Add `strings` and the two files.** Keys, English / French (`{barcode}`, `{card}` are placeholders):

| key | en | fr-FR |
|---|---|---|
| pad_label | RFID pad: | Platine RFID : |
| status_checking | Checking connection… | Vérification de la connexion… |
| status_connected | Connected | Connectée |
| status_disconnected | Disconnected | Déconnectée |
| status_off | Off on this computer | Désactivée sur ce poste |
| activate | Activate | Activer |
| deactivate | Deactivate | Désactiver |
| secured | Item {barcode} secured | Document {barcode} réactivé (antivol) |
| unsecured | Item {barcode} unsecured | Document {barcode} désactivé (antivol) |
| not_on_pad | Item {barcode} is not on the pad. Its security was not changed. | Le document {barcode} n'est pas sur la platine. Son antivol n'a pas été modifié. |
| change_failed | Could not change the security of item {barcode}. | Impossible de modifier l'antivol du document {barcode}. |
| change_unknown | The security of item {barcode} may not have changed. Check it on the pad. | L'antivol du document {barcode} n'a peut-être pas été modifié. Vérifiez-le sur la platine. |
| too_many | More than one item is on the pad. | Plusieurs éléments sont sur la platine. |
| patron_not_found | No single patron has card number {card}. | Aucun lecteur unique ne correspond à la carte {card}. |
| config_title | PadLocker settings | Paramètres PadLocker |
| service_url | Service URL | URL du service |
| idle_frequency | Checks per second when idle | Lectures par seconde au repos |
| active_frequency | Checks per second when active | Lectures par seconde en activité |
| requires_focus | Pause when the window is not in focus | Suspendre quand la fenêtre n'est pas active |
| onsite_unsecure | Unsecure items on on-site checkout | Désactiver l'antivol lors d'un prêt sur place |
| refused_secure | Secure items when a check-in is refused | Réactiver l'antivol quand un retour est refusé |
| save | Save configuration | Enregistrer la configuration |
| cancel | Cancel | Annuler |
| invalid_url | Enter an http or https URL, or leave it empty. | Saisissez une URL http ou https, ou laissez vide. |
| invalid_frequency | Enter a whole number from 1 to 20. | Saisissez un nombre entier de 1 à 20. |

- [ ] **Step 6: Run `PERL_TEST`.** Expected: PASS (load, template conventions, translations).
- [ ] **Step 7: Commit** `feat: scaffold the PadLocker plugin with translations`

---

### Task 2: Settings and preference import

**Files:** Modify `PadLocker.pm`; `templates/configure.tt`; test `t/30-settings.t`, `t/18-configure-csrf.t`

**Interfaces:**
- Produces: `$plugin->settings -> { service_url => '', idle_frequency => 1, active_frequency => 1, requires_focus => 0, onsite_unsecure => 0, refused_secure => 0 }` (stored values over these defaults; keys are the plugin-data keys).

- [ ] **Step 1: Write `t/30-settings.t`** (stub `store_data`/`retrieve_data` as `18-configure-csrf.t` does, mock `C4::Context::preference`)

```perl
is_deeply($fresh->settings, { service_url => '', idle_frequency => 1, active_frequency => 1,
    requires_focus => 0, onsite_unsecure => 0, refused_secure => 0 });
# install with PadLockerWebserviceURL='https://localhost:21645/', Idle='2',
# Active='10', RequiresFocus='1'
ok($plugin->install);
is($s->{service_url}, 'https://localhost:21645', 'trailing slash removed');
is($s->{idle_frequency}, 2); is($s->{active_frequency}, 10); is($s->{requires_focus}, 1);
# install with no preferences leaves the defaults; blank or 'abc' frequency -> 1
# install never overwrites a stored value
# configure POST: service_url 'javascript:alert(1)' or 'ftp://x' -> nothing stored, form re-rendered
# configure POST: idle_frequency '0', '21' or '1.5' -> nothing stored
# configure POST: unticked checkboxes -> 0
```

- [ ] **Step 2: Adapt `18-configure-csrf.t`** to the six keys (attack and success cases use `service_url`).
- [ ] **Step 3: Run `PERL_TEST`.** Expected: FAIL.
- [ ] **Step 4: Implement** `settings`, `configure`, `install`; template takes its labels from `strings(C4::Languages::getlanguage($cgi))`.
- [ ] **Step 5: Run `PERL_TEST`.** Expected: PASS. Open the settings page in the instance in English; save once.
- [ ] **Step 6: Commit** `feat: add PadLocker settings and import the old preferences`

---

### Task 3: Server side of circulation

**Files:** Modify `PadLocker.pm`; create `staticapi.json`, placeholder `js/padlocker.js`; test `t/40-circ-events.t`, `t/41-intranet-js.t`, `t/50-core-markers.t`

**Interfaces:**
- Consumes: `settings`, `strings`
- Produces: `after_circ_action(\%params)`; `events() -> [ { action => 'secure'|'unsecure', barcode => $str } ]` (Memory::Lite key `padlocker_events`); `api_namespace` `padlocker`; `static_routes`; `intranet_js() -> $html`
- Produces the client contract:

```html
<script type="application/json" id="padlocker-data">{...}</script>
<script src="/api/v1/contrib/padlocker/static/js/padlocker.js?v=1.0.0"></script>
```

```json
{ "url": "", "idleFrequency": 1, "activeFrequency": 1, "requiresFocus": false,
  "refusedSecure": false, "blockWithdrawn": false, "scannedBarcode": null,
  "events": [], "strings": {} }
```

- [ ] **Step 1: Prove the request is readable under Plack.** With a temporary `intranet_js` that logs `$ENV{REQUEST_METHOD}`, `$ENV{SCRIPT_NAME}` and `CGI->new->param('barcode')`, check in an item in the instance. Expected: `POST`, a path ending `/circ/returns.pl`, the barcode. If not, use the spec's fallback: record the value seen by `item_barcode_transform` (first call of the request, unmodified) and use that. Record the result in `DEVELOPMENT.md`; remove the logging.

- [ ] **Step 2: Write `t/40-circ-events.t`** (flush `Koha::Cache::Memory::Lite` between cases; mock checkout objects)

```perl
# interface 'intranet'
checkout issue            -> [{action=>'unsecure', barcode=>'B1'}]
renewal                   -> unsecure
checkin                   -> secure
checkout onsite, setting off -> []        # onsite_checkout true
checkout onsite, setting on  -> unsecure
two checkouts             -> two events in order
checkout whose item is gone  -> [], no exception
# interface 'api', 'sip', 'commandline' -> [] for every action
```

- [ ] **Step 3: Write `t/41-intranet-js.t`**

```perl
is($no_url->intranet_js, '', 'nothing without a service URL');
# data block decodes to the contract above with the stored settings and this request's events
# scannedBarcode: set only for POST + SCRIPT_NAME /circ/returns.pl + op cud-checkin|cud-affect_reserve,
#   and equals C4::Circulation::barcodedecode of the parameter; null on GET and on circulation.pl
# barcode q{a"</script><b>} -> output contains exactly two "</script>", JSON round-trips the value
# blockWithdrawn follows BlockReturnOfWithdrawnItems
```

- [ ] **Step 4: Write `t/50-core-markers.t`**, reading templates from `C4::Context->config('intrahtdocs') . '/prog/en'`: `returns.tt` contains `ret_notissued`, `ret_blocked`, `ret_datacorrupt`, `ret_withdrawn`, `id="wrong-branch-modal"`, `id="circ_returns_checkin"`; `circulation.tt` contains `id="barcode"` and `id="circ_circulation_issue"`; `checkin-search-box.inc` `id="ret_barcode"`; `renew-search-box.inc` `id="ren_barcode"`; `patron-search-box.inc` `id="findborrower"`; `catalogue-search-box.inc` `id="search-form"`; `cataloging-search.inc` `id="cat_search"`.
- [ ] **Step 5: Run `PERL_TEST`.** Expected: 40 and 41 FAIL, 50 PASS.
- [ ] **Step 6: Implement.** Barcode from `$params->{payload}{checkout}->item`; record only when `C4::Context->interface eq 'intranet'`; encode JSON with `</` escaped as `<\/`; add the template's `_csp_nonce` to the `src` script.
- [ ] **Step 7: Run `PERL_TEST`, then `restart_all` in the instance and request the static URL.** Expected: PASS; HTTP 200 with a JavaScript content type.
- [ ] **Step 8: Commit** `feat: record circulation events and pass them to the staff client`

---

### Task 4: Mock service

**Files:** Create `t/mock/padlocker-service.js`, `t/js/mock.test.js`

**Interfaces:**
- Produces: `startMock({ port = 0 }) -> Promise<{ url, place({ id, type, tags }), remove(id), clear(), secured /* Map tagId->bool */, calls /* [{path, body}] */, fail(path, 'error'|'hang'|'garbage'|null), close() }>`. `tags` is an array of tag ids; `type` defaults to `'Book'`, cards use `'Person'`.
- The same over HTTP for manual use: `POST /_mock/place|remove|clear|fail`, `GET /_mock/state`; CLI `node t/mock/padlocker-service.js --port 21645`.

- [ ] **Step 1: Write `t/js/mock.test.js`**: each protocol request returns the shape in the spec's table; `SetTagSecurity` updates `secured`; unknown tag → 404; every response has `Access-Control-Allow-Origin: *`; `OPTIONS` → 204 with allowed methods, `Content-Type` header and `Access-Control-Allow-Private-Network: true`; each `fail` mode behaves as named.
- [ ] **Step 2: Run `JS_TEST`.** Expected: FAIL.
- [ ] **Step 3: Implement with `node:http` only.**
- [ ] **Step 4: Run `JS_TEST`.** Expected: PASS.
- [ ] **Step 5: Commit** `test: add a mock PadLocker service`

---

### Task 5: Client — station switch, status and security changes

**Files:** Modify `js/padlocker.js`; create `t/js/helpers.js`, `t/js/security.test.js`

**Interfaces:**
- Consumes: the data contract (Task 3), `startMock` (Task 4)
- Produces: `PadLocker.create({ window, data }) -> { start(): Promise<void>, stop() }`; the script also exports it through `module.exports` under Node, and in a browser builds itself from `#padlocker-data` on DOM ready. All DOM, storage, location and `fetch` access goes through `window`.
- Produces in the DOM: `#padlocker-status` (`data-state` = `off|checking|connected|disconnected`), `#padlocker-toggle`, `#padlocker-messages` (children `.padlocker-success` / `.padlocker-warning`, set with `textContent`).
- Storage keys: `localStorage.PadLockerActive` (`"true"`/`"false"`), `sessionStorage.padlockerPending` (JSON list of events not yet confirmed).
- `helpers.js`: `page(path, bodyHtml, dataOverrides, mock) -> { window, client }`.

- [ ] **Step 1: Write `t/js/security.test.js`**, one test per line:

```
station off                      -> no calls to the mock; status off; toggle reads "Activate"
toggle on/off                    -> PadLockerActive updated; connectReader called; state follows
circulation.pl, unsecure B1      -> only B1's tags set isSecured:false, B2 on the pad untouched
circulation.pl, secure event     -> ignored
returns.pl, unsecure event       -> ignored
returns.pl, secure B1, two tags  -> both set true, one success message
item not on pad                  -> not_on_pad warning, no SetTagSecurity call
second tag fails                 -> change_failed warning, no success
item with no tags / garbage reply / error -> change_failed, no success
service hangs                    -> aborted after 5 s (use mock timers), status disconnected
pending entry left from last page -> change_unknown warning once, entry removed
event confirmed or warned        -> nothing left in padlockerPending
returns.pl + .ret_notissued + scannedBarcode      -> secured
.ret_blocked | #wrong-branch-modal | .ret_datacorrupt, refusedSecure false -> no change
same, refusedSecure true                          -> secured
.ret_withdrawn: blockWithdrawn false              -> no change even with refusedSecure
both notissued and a refused marker               -> secured once
circulation.pl with any marker                    -> no change
status widget                    -> in #circ_circulation_issue and #circ_returns_checkin; absent elsewhere until a warning
French strings in data           -> shown
```

- [ ] **Step 2: Run `JS_TEST`.** Expected: FAIL.
- [ ] **Step 3: Implement.** Write events to `padlockerPending` synchronously before any request; remove each when it succeeds or has been warned about. Send `SetTagSecurity` with `keepalive: true`. All requests use a 5 s `AbortController` timeout. Page is identified by `location.pathname` ending `/circ/circulation.pl` or `/circ/returns.pl`.
- [ ] **Step 4: Run `JS_TEST`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: change item security after checkout and checkin`

---

### Task 6: Client — pad input

**Files:** Modify `js/padlocker.js`; create `t/js/input.test.js`

**Interfaces:**
- Consumes: Task 5's `create`, `helpers.js`, storage and message elements
- Produces: polling started by `start()` after all security changes have finished; `sessionStorage.padlockerActiveUntil` (ms timestamp).

- [ ] **Step 1: Write `t/js/input.test.js`** (mock timers):

```
item present at first read        -> not submitted
item then placed, #barcode focused -> value set, form.requestSubmit() once
stays on pad                      -> not submitted again; removed and replaced -> submitted
allowed: #barcode #ret_barcode #ren_barcode #findborrower #search-form #cat_search,
         input[name=q] in a form resolving to /catalogue/search.pl
refused: other text input, textarea, input[name=q] of another search, body
placed while refused, then focus an allowed field -> still not submitted
document.hidden                   -> nothing
requiresFocus and no focus        -> nothing
two or three items                -> one too_many warning, cleared when back to one; nothing submitted; no alert()
Person card, allowed focus        -> GET /api/v1/patrons?cardnumber=<encoded>&_match=exact,
                                     then /cgi-bin/koha/circ/circulation.pl?borrowernumber=<patron_id>
card "A 1&2"                      -> query value round-trips exactly
0 or 2 matches, or API error      -> patron_not_found, no navigation
Person card, refused focus        -> no request
after a new item                  -> activeFrequency for 10 s, then idleFrequency; survives a new page
slow GetItems                     -> no overlapping requests
service down then back            -> status disconnected, then connected; polling resumes
a security change still running   -> no submission until it ends
```

- [ ] **Step 2: Run `JS_TEST`.** Expected: FAIL.
- [ ] **Step 3: Implement** with a `setTimeout` chain; retry `connectReader` every 5 s while disconnected.
- [ ] **Step 4: Run `JS_TEST`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: read items and patron cards from the pad`

---

### Task 7: End to end, documentation and CI

**Files:** Modify `README.md`, `DEVELOPMENT.md`, `CHANGELOG.md`, `.github/workflows/main.yml`

- [ ] **Step 1: Browser run in the instance** (Playwright or Chrome DevTools) with the mock on port 21645 and the plugin pointing at it. Each must pass, checked against `GET /_mock/state`: checkout unsecures; checkin secures; not-on-loan checkin secures; refused checkout changes nothing; refused checkin follows the setting; on-site checkout follows the setting; barcode from the pad checks out; patron card opens the patron; station off makes no requests. Repeat checkout and the settings page with the staff interface in French (install `fr-FR` in the instance). Fix and add a test for anything that fails.
- [ ] **Step 2: README**: install, settings, per-computer switch, removing the core customisation first, known limits from the spec, running the mock, what still needs checking on real hardware.
- [ ] **Step 3: CI**: add a `js_tests` job (`npm ci && npm run test:js`) that `release` also needs; add Koha `25.11` (branch `25.11.x`, image `25.11`) to the unit test matrix and remove any entry older than it.
- [ ] **Step 4: Run `PERL_TEST` and `JS_TEST`.** Expected: all PASS. `grep -rniE 'MT[0-9]{4}' .` outside `node_modules` returns nothing.
- [ ] **Step 5: Commit** `docs: document the plugin and test it in CI`

---

### Task 8: Core hook `after_checkin_attempt`

Separate from the plugin: its own worktree off Koha `main`. Use the `koha-contributor:koha-workflow`, `koha-prove`, `koha-qa` and `koha-bz` skills.

**Files:**
- Modify: `C4/Circulation.pm` (`AddReturn`), `t/lib/plugins/Koha/Plugin/Test.pm`, `t/db_dependent/Koha/Plugins/Circulation_hooks.t`

**Interfaces:**
- Produces: plugin method `after_checkin_attempt({ barcode => $str, item => Koha::Item|undef, returned => 0|1, messages => \%copy, checkout => checkout object|undef })`

- [ ] **Step 1: Search Bugzilla for an existing checkin-hook bug.** If one covers this, stop and report it.
- [ ] **Step 2: Write subtests** in `Circulation_hooks.t`: the hook fires exactly once, with the right `returned`, `item`, `checkout` and message keys, for a successful return, a not-issued item, an unknown barcode, a withdrawn item with `BlockReturnOfWithdrawnItems`, and a wrong branch; a hook that dies, or edits `messages`, leaves `AddReturn`'s result unchanged.
- [ ] **Step 3: Run `prove t/db_dependent/Koha/Plugins/Circulation_hooks.t`.** Expected: FAIL.
- [ ] **Step 4: Implement** by moving the body of `AddReturn` to `_add_return` and having `AddReturn` call it, call the hook once through `Koha::Plugins->call`, and return the same list.
- [ ] **Step 5: Run that test and `t/db_dependent/Circulation.t`, then the QA script.** Expected: PASS.
- [ ] **Step 6: File an enhancement, commit as `Bug NNNNN: Add an after_checkin_attempt plugin hook` with a test plan, attach with `git bz` and set "Needs Signoff".** Filing is approved in the spec.
