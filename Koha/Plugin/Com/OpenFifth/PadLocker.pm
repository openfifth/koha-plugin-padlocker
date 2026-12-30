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

use C4::Context;
use C4::Languages;
use JSON::MaybeXS ();

our $VERSION         = '1.0.0';
our $MINIMUM_VERSION = "25.11.00";

# Plugin settings and their defaults.
my %DEFAULTS = (
    service_url      => '',
    idle_frequency   => 1,
    active_frequency => 1,
    requires_focus   => 0,
    onsite_unsecure  => 0,
    refused_secure   => 0,
);

my @FREQUENCIES = qw( idle_frequency active_frequency );
my $MAX_FREQUENCY = 20;

# The system preferences used by the core customisation this plugin replaces.
my %OLD_PREFERENCES = (
    service_url      => 'PadLockerWebserviceURL',
    idle_frequency   => 'PadLockerIdleRefreshFrequency',
    active_frequency => 'PadLockerActiveRefreshFrequency',
    requires_focus   => 'PadLockerRequiresFocus',
);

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

# Import the old system preferences, without overwriting anything already set.
# The preferences themselves are left in place.
sub install {
    my ($self) = @_;

    my %import;
    for my $key ( keys %OLD_PREFERENCES ) {
        next if defined $self->retrieve_data($key);

        my $value = C4::Context->preference( $OLD_PREFERENCES{$key} );
        next unless defined $value && length $value;

        if ( $key eq 'service_url' ) {
            $value = _clean_url($value);
            next unless defined $value;
        } elsif ( $key eq 'requires_focus' ) {
            $value = $value ? 1 : 0;
        } else {
            next unless $value =~ /\A[0-9]+\z/ && $value >= 1;
            $value = $MAX_FREQUENCY if $value > $MAX_FREQUENCY;
        }
        $import{$key} = $value;
    }
    $self->store_data( \%import ) if %import;

    return 1;
}

sub upgrade   { return 1 }
sub uninstall { return 1 }

sub settings {
    my ($self) = @_;

    return { map { $_ => $self->retrieve_data($_) // $DEFAULTS{$_} } keys %DEFAULTS };
}

sub configure {
    my ($self) = @_;
    my $cgi = $self->{'cgi'};

    my $settings = $self->settings;
    my %errors;

    # Only a POST carrying op=cud-save changes anything.
    if ( ( $cgi->request_method // '' ) eq 'POST' && ( scalar( $cgi->param('op') ) // '' ) eq 'cud-save' ) {
        my %submitted = map { $_ => scalar( $cgi->param($_) ) // '' } 'service_url', @FREQUENCIES;
        my %new = %submitted;
        $new{$_} = $cgi->param($_) ? 1 : 0 for qw( requires_focus onsite_unsecure refused_secure );

        $new{service_url} = _clean_url( $new{service_url} );
        $errors{service_url} = 1 unless defined $new{service_url};
        for my $key (@FREQUENCIES) {
            $errors{$key} = 1
                unless $new{$key} =~ /\A[0-9]+\z/ && $new{$key} >= 1 && $new{$key} <= $MAX_FREQUENCY;
        }

        if ( !%errors ) {
            $self->store_data( \%new );
            return $self->go_home;
        }
        $settings = { %new, %submitted };
    }

    my $template = $self->get_template( { file => 'templates/configure.tt' } );
    $template->param(
        T        => $self->strings( C4::Languages::getlanguage($cgi) ),
        settings => $settings,
        errors   => \%errors,
    );
    return $self->output_html( $template->output() );
}

# An empty string or an http(s) URL without its trailing slash; undef otherwise.
sub _clean_url {
    my ($url) = @_;

    $url =~ s/\A\s+|\s+\z//g;
    return '' unless length $url;
    return unless $url =~ m{\Ahttps?://[^\s"'<>]+\z}i;
    $url =~ s{/+\z}{};
    return $url;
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
