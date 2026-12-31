# PadLocker plugin: design

Status: approved.

## Intent

Replace a local Koha core customisation that integrates the Bibliotheca PadLocker
(a desk pad that reads tags and sets their security state) with a plugin, so
that a Koha 25.11 system no longer needs core edits for it.

## Goals

- Demagnetise (unsecure) an item when it is checked out, or renewed through the
  checkout form.
- Remagnetise (secure) an item when it is checked in.
- Read an item or patron card placed on the pad into staff search and
  circulation fields.
- Show reader status on the checkout and checkin pages, with a per-computer
  on/off switch.
- Provide plugin settings in place of the four system preferences.
- Be translatable, with French provided.
- Fix the defects in the old behaviour (below).
- Be developable and testable with no PadLocker hardware or web service.
- Propose a core hook so the plugin can stop reading the checkin page.

## Non-goals

- Self-checkout, SIP2, API or batch-tool circulation.
- Using the new core hook. That is a later change, once the hook is accepted.
- Releasing, or creating a remote repository.

## Anti-goals

- Unsecuring anything that Koha did not just issue or renew.
- Submitting a form the user did not expect to submit.
- Failing silently when a security change did not happen.

## Constraints

- Target: Koha 25.11. No core changes needed to run the plugin.
- 26.05 is also supported. 26.11 replaced the checkin page, so on 26.11 and
  later the plugin warns and does nothing until it handles the new page.
- No customer name in code, commits, docs or the Bugzilla bug.
- No push, remote repository or release without explicit approval.
- No hardware or web service available. The service protocol below is inferred
  from the old client code and is unverified against a real PadLocker.

## Approaches

For learning that an item which is not on loan was checked in (core's
`after_circ_action` does not fire for it):

1. **Read Koha's "Not checked out" message on the checkin page.** Works on 25.11
   with no core change. Breaks silently for those items if the markup changes.
2. **A new core hook** fired after every checkin attempt. Robust, but needs a
   core patch carried locally until accepted upstream.

Reading everything from the page was rejected: the existing hook covers the main
cases more reliably.

**Chosen:** 1 for the plugin now, and also file and submit 2 to Bugzilla as the
long-term answer.

## Plugin design

`Koha::Plugin::Com::OpenFifth::PadLocker`, following `koha-plugin-template`
(metadata, licence headers, wrapper template, POST-only CSRF-protected
configure, CSP nonce, `package.json`, changelog, tests, workflow). The workflow
test matrix includes 25.11. `minimum_version` is 25.11.

### Server side

- `after_circ_action` records `{ action, barcode }` in `%ENV`, which is per
  request. (Not `Koha::Cache::Memory::Lite`: under Plack every `CGI->new`
  empties it, so events were lost before the page was rendered.) `checkout`
  and `renewal` mean unsecure; `checkin` means secure. A request may record
  several. The payload has no barcode, so it is taken from the checkout's item.
  On-site checkouts (`checkout->onsite_checkout`) unsecure only if the setting
  for them is on.
- Events are recorded only when `C4::Context->interface` is `intranet`, so API,
  SIP and command-line circulation are ignored explicitly.
- `intranet_js` emits, on staff pages, the settings, this request's recorded
  events, and (on a checkin POST) the scanned barcode, run through
  `C4::Circulation::barcodedecode` as `returns.pl` does. It then loads the
  client script from a plugin static route. Data is emitted as escaped JSON.
  Nothing is emitted if no service URL is set.
- The hook is given no request object, so the plugin reads the request method
  and `barcode` parameter itself with `CGI->new`. This must be proved under
  Plack before anything is built on it; the fallback is to note the scanned
  value through the `item_barcode_transform` hook without changing it.
- `configure` stores: service URL (http or https only), idle polls per second,
  active polls per second (both 1 to 20, default 1), "require window focus",
  "unsecure items on on-site checkout" (default off) and "secure items when a
  checkin is refused" (default off).
- `install` imports values from the old system preferences
  (`PadLockerWebserviceURL`, `PadLockerIdleRefreshFrequency`,
  `PadLockerActiveRefreshFrequency`, `PadLockerRequiresFocus`) if present. It
  does not delete them.

### Client side

**Station switch.** Stored in `localStorage` under `PadLockerActive`, the old
key, so stations already switched on stay on. When off, no requests are made to
the service. Status (checking, connected, disconnected, off) and the switch
appear on the checkout and checkin pages.

**Which events apply.** Unsecure events apply only on `circ/circulation.pl`,
secure events only on `circ/returns.pl`. (Checkout can check an item in first;
that checkin must not secure it.)

**Markers on the checkin page.** The plugin matches element ids and classes,
never message text, so translated pages behave the same. Core gives most of
these messages a class but no id.

- Not on loan: `.ret_notissued`. Secure the scanned barcode.
- Refused, item still on loan: `#wrong-branch-modal`, `.ret_blocked` (lost),
  `.ret_datacorrupt`, or `.ret_withdrawn` when `BlockReturnOfWithdrawnItems` is
  on (the server passes that preference). Secure the scanned barcode only if the
  "refused checkin" setting is on. "Not on loan" takes precedence.

A refused checkout never unsecures anything.

**Changing security.** Ask the service what is on the pad, find the item whose
id equals the barcode, and set every one of its tags. If it is not on the pad,
or the service fails or is unreachable, show a warning naming the barcode. Show
success only when every tag succeeded. Never act on a different item.

**Polling.** On every staff page while the station is on. The first read after a
page load only remembers what is there. A newly placed item is then acted on
once; it must be removed and replaced to act again. Polling runs at the active
rate for 10 seconds after a new item, otherwise at the idle rate. Requests do
not overlap. Nothing is acted on while the tab is hidden, or, if "require window
focus" is set, while the window lacks focus. A lost connection is retried and
reflected in the status.

**Typing and submitting.** A barcode is entered and its form submitted only if
the focused field is one of: the checkout, checkin or renew barcode box, the
patron search box, or a catalogue search box (header or advanced search).
Otherwise it is ignored.

**Patron card** (item of type `Person`). Same focus rule. Look up the patron by
exact card number through `/api/v1/patrons` and open their checkout page. Show a
warning if there is not exactly one match.

**More than one item.** While more than one is on the pad, show an on-page
warning and submit nothing. No `alert()`.

### Differences from the old behaviour

| Old | New |
|-----|-----|
| Sets the first tag on the pad, whatever it is | Sets only the processed item's tags |
| Types into whatever has focus | Only the fields listed above |
| Alerts at exactly two items | Warns at any count above one |
| Patron lookup matches part of a card number | Exact match only |
| Secures on some refused checkins while the item stays on loan | A setting, off by default |
| Unsecures on on-site checkout | A setting, off by default |
| Skips securing after a transfer receipt or location update, even if not on loan | Secures it |

### Translation

Interface strings (settings page, status, warnings) live in one file per
language under the plugin's `i18n/`, with English as the fallback and French
(`fr-FR`, also used for other French variants) provided. The language is the
staff interface's, from `C4::Languages::getlanguage`. The client script receives
its strings with its other data. A test checks every language has every key.

### Service protocol (inferred)

| Request | Body | Response used |
|---------|------|---------------|
| `GET /IsConnected` | | `{ "IsConnectedResult": bool }` |
| `POST /connectReader` | | status 200 |
| `GET /GetItems` | | `{ "GetItemsResult": [ { "Id", "Type", "Tags": [ { "Id" } ] } ] }` |
| `POST /SetTagSecurity` | `{ "tagId", "isSecured" }` | status 200 |

`Id` of an item is its barcode; of a `Person`, the card number. The old code
sends and reads nothing else.

### Known limits

- If the pad reports a barcode differently from what Koha stores (input filters,
  transform plugins), the item is not matched and a warning is shown.
- The service must allow cross-origin requests from the staff interface, as the
  old integration required. Newer browsers may also ask permission for a page to
  reach a local service. Neither can be verified without the real service.
- The core customisation and the plugin must not be active together.
- Checkins made from the checkouts table on the checkout page do not secure the
  item and show no warning: they happen in a background request with no page to
  act on them.

## Mock service and tests

- A small mock of the service in the repository, with a control interface to
  place and remove items and to force failures. It is also usable by hand
  against a test Koha.
- Perl tests: hook recording, what `intranet_js` emits, configure (including
  CSRF and method rules), preference import, template conventions.
- JavaScript tests for the client behaviour above, against the mock.
- A test that fails if `returns.tt` in the Koha under test no longer has the
  markers above, or the barcode fields have changed.
- One end-to-end pass in a disposable Koha 25.11 test instance, in a browser,
  against the mock: checkout, checkin, not-on-loan checkin, refused checkout,
  pad input, patron card.

## Core hook (separate piece of work)

- New plugin hook `after_checkin_attempt`, fired exactly once for every call to
  `C4::Circulation::AddReturn`, whatever the outcome: returned, refused, not on
  loan or unknown barcode. `AddReturn` has several early returns, so the call
  goes in a wrapper around its body. It therefore also fires for API and SIP
  checkins, as `after_circ_action` does (consumers filter by
  `C4::Context->interface`), and not while the checkin page is still waiting for
  a confirmation.
- Payload: `barcode`, `item` (undef if unknown), `returned` (boolean),
  `messages`, `checkout` (undef if none). It must not change the return result,
  and a failing plugin must not break checkin.
- Patch against Koha `main` with tests, a new Bugzilla enhancement and a test
  plan. Search for an existing bug first. The hook name may change in QA.
- Filing and attaching are approved as part of this design.

## Left to the builder

File layout, static route wiring, warning presentation, JavaScript test tooling,
mock implementation, retry timing, and the internal shape of the core patch.
