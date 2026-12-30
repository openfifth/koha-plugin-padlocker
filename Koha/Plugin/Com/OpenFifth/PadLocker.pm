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

package Koha::Plugin::Com::OpenFifth::PadLocker;

use Modern::Perl;

use base qw(Koha::Plugins::Base);

use JSON::MaybeXS ();

our $VERSION         = '1.0.0';
our $MINIMUM_VERSION = "25.11.00";

our $metadata = {
    name   => 'PadLocker',
    author => 'Open Fifth',

    # Koha's plugin management screen does not render the 'license' field, so
    # the licence is also stated in the description.
    description =>
        'Secures and unsecures items on a Bibliotheca PadLocker pad during circulation. Licensed under AGPL-3.0-or-later.',
    date_authored   => '2026-12-30',
    date_updated    => '2026-12-30',
    minimum_version => $MINIMUM_VERSION,
    maximum_version => undef,
    version         => $VERSION,
    license         => 'AGPL-3.0-or-later',
    license_url     => 'https://www.gnu.org/licenses/agpl-3.0.html',
};

sub new {
    my ( $class, $args ) = @_;

    $args->{'metadata'} = $metadata;
    $args->{'metadata'}->{'class'} = $class;

    return $class->SUPER::new($args);
}

# The interface strings for a staff language: English, overlaid with the
# language's own file. Any French variant uses the fr-FR one.
sub strings {
    my ( $self, $lang ) = @_;

    my $strings = $self->_read_strings('en');
    $lang = 'fr-FR' if ( $lang // '' ) =~ /^fr/;

    return $strings if !$lang || $lang eq 'en' || $lang !~ /\A[A-Za-z-]+\z/;
    return { %$strings, %{ $self->_read_strings($lang) } };
}

sub _read_strings {
    my ( $self, $lang ) = @_;

    my $file = $self->bundle_path . "/i18n/$lang.json";
    return {} unless -f $file;

    open my $fh, '<:raw', $file or die "Cannot read $file: $!";
    local $/;
    return JSON::MaybeXS->new( utf8 => 1 )->decode( scalar <$fh> );
}

1;
