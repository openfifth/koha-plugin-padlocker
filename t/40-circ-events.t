use Modern::Perl;
use Test::More;
use Koha::Cache::Memory::Lite;

my $plugin_dir = $ENV{KOHA_PLUGIN_DIR} || '.';
unshift @INC, $plugin_dir;

package FakeItem;
sub new     { bless { barcode => $_[1] }, $_[0] }
sub barcode { $_[0]->{barcode} }

package FakeCheckout;
sub new             { my ( $c, %a ) = @_; bless {%a}, $c }
sub item            { my $b = $_[0]->{barcode}; defined $b ? FakeItem->new($b) : undef }
sub onsite_checkout { $_[0]->{onsite} // 0 }

package main;

my $class = 'Koha::Plugin::Com::OpenFifth::PadLocker';
use_ok($class);

my %store = ( __INSTALLED__ => 1 );
{
    no strict 'refs';
    no warnings 'redefine';
    *{"${class}::store_data"}    = sub { my $d = $_[1]; @store{ keys %$d } = values %$d };
    *{"${class}::retrieve_data"} = sub { $store{ $_[1] } };
}
my $plugin = $class->new( { enable_plugins => 1 } );

sub events_for {
    my (@actions) = @_;
    Koha::Cache::Memory::Lite->flush;
    while ( my ( $action, $checkout ) = splice( @actions, 0, 2 ) ) {
        $plugin->after_circ_action( { action => $action, payload => { checkout => FakeCheckout->new(%$checkout) } } );
    }
    return $plugin->events;
}

C4::Context->interface('intranet');
is_deeply( events_for( checkout => { barcode => 'B1' } ), [ { action => 'unsecure', barcode => 'B1' } ], 'checkout' );
is_deeply( events_for( renewal  => { barcode => 'B1' } ), [ { action => 'unsecure', barcode => 'B1' } ], 'renewal' );
is_deeply( events_for( checkin  => { barcode => 'B1' } ), [ { action => 'secure',   barcode => 'B1' } ], 'checkin' );
is_deeply( events_for( checkout => { barcode => 'B1', onsite => 1 } ), [], 'on-site checkout ignored by default' );
is_deeply( events_for( renewal  => { barcode => 'B1', onsite => 1 } ), [], 'on-site renewal ignored by default' );
is_deeply(
    events_for( checkin => { barcode => 'B1', onsite => 1 } ),
    [ { action => 'secure', barcode => 'B1' } ], 'on-site checkin still secures'
);
$store{onsite_unsecure} = 1;
is_deeply(
    events_for( checkout => { barcode => 'B1', onsite => 1 } ),
    [ { action => 'unsecure', barcode => 'B1' } ], 'on-site checkout when the setting is on'
);
is_deeply(
    events_for( checkout => { barcode => 'B1' }, checkout => { barcode => 'B2' } ),
    [ { action => 'unsecure', barcode => 'B1' }, { action => 'unsecure', barcode => 'B2' } ],
    'several in one request, in order'
);
is_deeply( events_for( checkout => {} ),                      [], 'item gone: nothing recorded' );
is_deeply( events_for( checkout => { barcode => '' } ),       [], 'no barcode: nothing recorded' );
is_deeply( events_for( something_new => { barcode => 'B1' } ), [], 'unknown action ignored' );

for my $interface (qw( api sip commandline opac )) {
    C4::Context->interface($interface);
    is_deeply(
        events_for( checkout => { barcode => 'B1' }, renewal => { barcode => 'B1' }, checkin => { barcode => 'B1' } ),
        [], "$interface ignored"
    );
}

done_testing();
