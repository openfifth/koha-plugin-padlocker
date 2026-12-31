use Modern::Perl;
use Test::More;
use Test::MockModule;
use CGI;

my $plugin_dir = $ENV{KOHA_PLUGIN_DIR} || '.';
unshift @INC, $plugin_dir;

my $class = 'Koha::Plugin::Com::OpenFifth::PadLocker';
use_ok($class);

package FakeTemplate;
my %params;
sub new    { bless {}, shift }
sub param  { my ( $self, %p ) = @_; @params{ keys %p } = values %p }
sub output { 'rendered' }
package main;

my ( %store, $rendered, $went_home );
{
    no strict 'refs';
    no warnings 'redefine';
    *{"${class}::store_data"}    = sub { my $d = $_[1]; @store{ keys %$d } = values %$d };
    *{"${class}::retrieve_data"} = sub { $store{ $_[1] } };
    *{"${class}::get_template"}  = sub { %params = (); FakeTemplate->new };
    *{"${class}::output_html"}   = sub { $rendered++ };
    *{"${class}::go_home"}       = sub { $went_home++ };
}

my %pref;
my $context = Test::MockModule->new('C4::Context');
my $original = \&C4::Context::preference;
$context->mock( preference => sub { exists $pref{ $_[1] } ? $pref{ $_[1] } : $original->(@_) } );

my @old = qw(PadLockerWebserviceURL PadLockerIdleRefreshFrequency PadLockerActiveRefreshFrequency PadLockerRequiresFocus);

sub fresh {
    my (%prefs) = @_;
    %store = ();
    %pref  = ( ( map { $_ => undef } @old ), %prefs );
    return $class->new( { enable_plugins => 1 } );    # runs install()
}

my %defaults = (
    service_url      => '',
    idle_frequency   => 1,
    active_frequency => 1,
    requires_focus   => 0,
    onsite_unsecure  => 0,
    refused_secure   => 0,
);
is_deeply( fresh()->settings, \%defaults, 'defaults with no old preferences' );

my $plugin = fresh(
    PadLockerWebserviceURL          => 'https://localhost:21645/',
    PadLockerIdleRefreshFrequency   => '2',
    PadLockerActiveRefreshFrequency => '10',
    PadLockerRequiresFocus          => '1',
);
is_deeply(
    $plugin->settings,
    { %defaults, service_url => 'https://localhost:21645', idle_frequency => 2, active_frequency => 10, requires_focus => 1 },
    'old preferences imported, trailing slash removed'
);

is( fresh( PadLockerIdleRefreshFrequency => 'abc' )->settings->{idle_frequency},  1,  'junk frequency ignored' );
is( fresh( PadLockerIdleRefreshFrequency => '' )->settings->{idle_frequency},     1,  'blank frequency ignored' );
is( fresh( PadLockerActiveRefreshFrequency => '50' )->settings->{active_frequency}, 20, 'high frequency capped' );
is( fresh( PadLockerWebserviceURL => 'ftp://x' )->settings->{service_url},        '', 'bad URL not imported' );

$plugin = fresh();
$store{service_url} = 'http://kept:1';
%pref = ( %pref, PadLockerWebserviceURL => 'http://other:2' );
$plugin->install;
is( $plugin->settings->{service_url}, 'http://kept:1', 'install never overwrites a stored value' );

sub save {
    my (%form) = @_;
    my $plugin = fresh();
    local $ENV{REQUEST_METHOD} = 'POST';
    $plugin->{cgi} = CGI->new( { op => 'cud-save', idle_frequency => 1, active_frequency => 1, %form } );
    ( $rendered, $went_home ) = ( 0, 0 );
    $plugin->configure;
    return $plugin;
}

for my $bad (
    [ service_url => 'javascript:alert(1)' ], [ service_url => 'ftp://x' ], [ service_url => 'http://a b' ],
    [ idle_frequency => '0' ], [ idle_frequency => '21' ], [ active_frequency => '1.5' ],
    )
{
    my %before = %defaults;
    my $p = save(@$bad);
    is_deeply( $p->settings, \%before, "@$bad: nothing stored" );
    is( $rendered, 1, "@$bad: form shown again" );
    is( $went_home, 0, "@$bad: not treated as saved" );
    ok( $params{errors}{ $bad->[0] }, "@$bad: error reported" );
}

$plugin = save( service_url => ' http://localhost:21645/ ', onsite_unsecure => 1, refused_secure => 1, requires_focus => 1 );
is( $went_home, 1, 'valid form saved' );
is_deeply(
    $plugin->settings,
    { %defaults, service_url => 'http://localhost:21645', onsite_unsecure => 1, refused_secure => 1, requires_focus => 1 },
    'values stored'
);

$plugin = save( service_url => '' );
is_deeply( $plugin->settings, \%defaults, 'unticked boxes are stored as off, empty URL allowed' );

my $p = fresh();
$pref{Version} = '26.1100000';
$p->{cgi} = CGI->new( {} );
$p->configure;
ok( $params{unsupported}, 'the settings page warns on an unsupported Koha' );
$pref{Version} = '25.1100000';
$p->configure;
ok( !$params{unsupported}, 'and not on a supported one' );

is( $p->{metadata}{maximum_version}, '26.10', 'declared as not for 26.11' );
ok( '26.0599000' <= $p->{metadata}{maximum_version}, 'which still covers 26.05 maintenance releases' );
ok( '26.1100000' > $p->{metadata}{maximum_version},  'and excludes 26.11' );

done_testing();
