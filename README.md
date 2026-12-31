# Koha PadLocker plugin

Drives a Bibliotheca PadLocker pad from Koha's staff interface.

**Supported: Koha 25.11 and 26.05.** 26.11 replaced the check-in page, which the
plugin does not handle yet. On 26.11 and later it warns staff and does not touch
the pad, so **items are not secured or unsecured there**.

It:

- unsecures items when they are checked out or renewed at the checkout screen;
- secures items when they are checked in on the check-in page;
- types the barcode of an item placed on the pad into a barcode or search box,
  and opens a patron's checkout page for a patron card;
- shows the pad's status, with an on/off switch for each computer.

API, SIP and self-checkout circulation never touch the pad.

## Install

1. **Remove any earlier PadLocker customisation of Koha first.** The two must
   not be active together.
2. Upload the `.kpz` under *Administration > Plugins*, and restart Plack.
3. Open the plugin's *Configure* action and set the service URL.
4. On each desk computer with a pad, open the checkout or check-in page and
   press *Activate*. Computers already activated by the earlier customisation
   stay activated.

Settings from the earlier system preferences (`PadLockerWebserviceURL`,
`PadLockerIdleRefreshFrequency`, `PadLockerActiveRefreshFrequency`,
`PadLockerRequiresFocus`) are imported when the plugin is installed. A rate
above 20 per second is reduced to 20.

## Settings

| Setting | Default |
|---------|---------|
| Service URL | empty (plugin inactive) |
| Checks per second when idle / active | 1 / 1 |
| Pause when the window is not in focus | off |
| Unsecure items on on-site checkout | off |
| Secure items when a check-in is refused | off |

## At the desk

- Security is changed only on the item Koha has just processed. If it is not on
  the pad, or the change fails, a warning names it.
- If the next page loads before a change has finished, that page says so.
- An item placed on the pad is typed into a barcode, patron or catalogue search
  box only when that box has focus. It is read once: remove it and put it back
  to read it again.
- While more than one thing is on the pad, nothing is read from it.

## Known limits

- **Check in on the check-in page.** Items checked in from the list of current
  loans on the checkout page are **not secured, and no warning is shown**. The
  earlier customisation behaved the same way. Renewals from that list do not
  touch the pad either.
- Tested under Plack only. The browser behaviour has been tried on 25.11; 26.05
  is covered by the automated tests alone.
- If you enforce a Content-Security-Policy on the staff interface (off by
  default), allow the service in it, for example
  `connect-src 'self' http://localhost:21645`. Otherwise the browser blocks the
  pad.
- **Not yet tried with a real PadLocker.** The service protocol was inferred
  from earlier client code and tested against a mock. Before going live, check
  checkout, check-in, reading items and cards, and multi-tag items on real
  hardware.
- The service must allow cross-origin requests from the staff interface. Some
  browsers also ask permission for a page to reach a service on the computer.
- If the pad reports a barcode differently from what Koha stores (barcode input
  filters or transform plugins), the item is not matched and a warning is shown.
- Securing an item that is not on loan, or on a refused check-in, relies on
  parts of Koha's check-in page. `t/50-core-markers.t` checks they are still
  there.

## Development

See `DEVELOPMENT.md`.

## Licence

GNU Affero General Public License v3.0 or later. See `LICENSE`.
