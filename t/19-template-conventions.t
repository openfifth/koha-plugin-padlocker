# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Copyright 2026 Open Fifth
#
# This program is free software: you can redistribute it and/or modify it
# under the terms of the GNU Affero General Public License as published by
# the Free Software Foundation, either version 3 of the License, or (at your
# option) any later version.
#
# This program is distributed in the hope that it will be useful, but WITHOUT
# ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or
# FITNESS FOR A PARTICULAR PURPOSE. See the GNU Affero General Public License
# for more details.
#
# You should have received a copy of the GNU Affero General Public License
# along with this program. If not, see <https://www.gnu.org/licenses/>.

use Modern::Perl;
use Test::More;
use Path::Tiny qw(path);

my $plugin_dir = $ENV{KOHA_PLUGIN_DIR} || '.';
my $dir        = path($plugin_dir)->child('Koha/Plugin/Com/OpenFifth/PadLocker/templates');

# Every page must go through core's plugin wrapper and stay CSP-safe, so a
# page can't quietly drift back to a hand-built skeleton or an inline script
# a Content-Security-Policy would block.
my @templates = sort map { $_->basename } $dir->children(qr/\.tt\z/);
ok( scalar @templates, 'found templates to check' );

for my $name (@templates) {
    my $tt = $dir->child($name)->slurp_utf8;

    like( $tt, qr/\[% WRAPPER 'wrapper-staff-tool-plugin\.inc' %\]/, "$name: uses core's staff plugin wrapper" );
    like( $tt, qr/\[% SET method = '(?:tool|report|configure)' %\]/,  "$name: sets the wrapper's method" );
    like( $tt, qr/\[% SET plugin_title = /,                           "$name: sets the wrapper's plugin_title" );

    for my $skeleton (qw(doc-head-open.inc doc-head-close.inc header.inc cat-search.inc intranet-bottom.inc tools-menu.inc admin-menu.inc)) {
        unlike( $tt, qr/\Q$skeleton\E/, "$name: does not hand-build the page with $skeleton" );
    }
    unlike( $tt, qr/MACRO jsinclude/, "$name: does not define jsinclude (the wrapper replaces it)" );
    unlike( $tt, qr/<body\b/,         "$name: does not open its own <body>" );

    my @untagged = grep { !/nonce=/ } $tt =~ /(<(?:script|style)\b[^>]*>)/g;
    is_deeply( \@untagged, [], "$name: every inline <script> and <style> carries a CSP nonce" );

    unlike( $tt, qr/\s on(?:click|change|submit|input|keyup|keydown|load)\s*=/i, "$name: no inline event handlers (blocked by CSP)" );
}

# Pages that submit forms must POST with a CSRF token and a cud- op.
my $configure = $dir->child('configure.tt')->slurp_utf8;
my @forms     = $configure =~ /(<form\b[^>]*>)/g;
ok( scalar @forms, 'configure.tt has a form' );
for my $form (@forms) {
    like( $form, qr/method="post"/i,                                  'configure.tt: form submits by POST' );
    like( $form, qr{action="/cgi-bin/koha/plugins/run\.pl"},          'configure.tt: form has an explicit action' );
}
like( $configure, qr/\[% INCLUDE 'csrf-token\.inc' %\]/,              'configure.tt: form carries a CSRF token' );
like( $configure, qr/name="op" value="cud-save"/,                     'configure.tt: form uses op=cud-save' );
like( $configure, qr/name="class" value="\[% CLASS \| html %\]"/,     'configure.tt: class field is html-escaped' );
like( $configure, qr/name="method" value="\[% METHOD \| html %\]"/,   'configure.tt: method field is html-escaped' );
unlike( $configure, qr/name="save"/,                                  'configure.tt: no state-changing save=1 parameter' );

done_testing();
