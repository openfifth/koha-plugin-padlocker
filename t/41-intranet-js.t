use Modern::Perl;
use utf8;
use Test::More;
use Test::MockModule;
use CGI;
use JSON::MaybeXS;
use Koha::Cache::Memory::Lite;

my $plugin_dir = $ENV{KOHA_PLUGIN_DIR} || '.';
unshift @INC, $plugin_dir;

my $class = 'Koha::Plugin::Com::OpenFifth::PadLocker';
use_ok($class);

my %store = ( __INSTALLED__ => 1 );
my %query;
my $requests = 0;
{
    no strict 'refs';
    no warnings 'redefine';
    *{"${class}::store_data"}    = sub { my $d = $_[1]; @store{ keys %$d } = values %$d };
    *{"${class}::retrieve_data"} = sub { $store{ $_[1] } };
    # Under Plack, Koha empties its request caches in every CGI->new.
    *{"${class}::_request"} = sub { $requests++; Koha::Cache::Memory::Lite->flush; CGI->new( {%query} ) };
}
my $plugin = $class->new( { enable_plugins => 1 } );

my %pref = ( itemBarcodeInputFilter => 'whitespace', BlockReturnOfWithdrawnItems => 0 );
my $context = Test::MockModule->new('C4::Context');
my $original = \&C4::Context::preference;
$context->mock( preference => sub { exists $pref{ $_[1] } ? $pref{ $_[1] } : $original->(@_) } );
C4::Context->interface('intranet');

my $languages = Test::MockModule->new('C4::Languages');
my $language  = 'en';
$languages->mock( getlanguage => sub { $language } );

sub output_for {
    my (%env) = @_;
    local $ENV{REQUEST_METHOD} = $env{method} // 'GET';
    local $ENV{SCRIPT_NAME}    = $env{script} // '/intranet/circ/returns.pl';
    return $plugin->intranet_js;
}

sub data_for {
    my $html = output_for(@_);
    my ($json) = $html =~ m{<script type="application/json" id="padlocker-data">(.*?)</script>}s;
    return JSON::MaybeXS->new->decode($json);
}

delete $ENV{PADLOCKER_EVENTS};
is( output_for(), '', 'nothing without a service URL' );

%store = ( %store, service_url => 'http://localhost:1', active_frequency => 7, refused_secure => 1 );

my $html = output_for();
like(
    $html, qr{<script(?: nonce="[^"]*")? src="/api/v1/contrib/padlocker/static/js/padlocker\.js\?v=1\.0\.0"></script>},
    'loads the client'
);

my $data = data_for();
is_deeply(
    [ sort keys %$data ],
    [ sort qw(url idleFrequency activeFrequency requiresFocus refusedSecure blockWithdrawn scannedBarcode events strings) ],
    'the data contract'
);
is( $data->{url},             'http://localhost:1' );
is( $data->{idleFrequency},   1 );
is( $data->{activeFrequency}, 7 );
ok( !$data->{requiresFocus},  'requiresFocus' );
ok( $data->{refusedSecure},   'refusedSecure' );
ok( !$data->{blockWithdrawn}, 'blockWithdrawn' );
is_deeply( $data->{events}, [], 'no events' );
is( $data->{strings}{activate}, 'Activate' );
$language = 'fr-FR';
is( data_for()->{strings}{status_connected}, 'Connectée', 'French strings, accents intact' );
$language = 'en';

$pref{BlockReturnOfWithdrawnItems} = 1;
ok( data_for()->{blockWithdrawn}, 'blockWithdrawn follows the preference' );

# the scanned barcode
%query = ( barcode => ' AB 12 ', op => 'cud-checkin' );
is( data_for( method => 'POST' )->{scannedBarcode}, 'AB12', 'filtered as returns.pl does' );
is( data_for( method => 'POST', script => '/cgi-bin/koha/circ/returns.pl' )->{scannedBarcode}, 'AB12', 'under CGI too' );
is( data_for( method => 'GET' )->{scannedBarcode},                                             undef,  'not on GET' );
is( data_for( method => 'POST', script => '/intranet/circ/circulation.pl' )->{scannedBarcode}, undef, 'only returns.pl' );
$query{op} = 'cud-affect_reserve';
is( data_for( method => 'POST' )->{scannedBarcode}, 'AB12', 'hold confirmation' );
$query{op} = 'cud-transfer';
is( data_for( method => 'POST' )->{scannedBarcode}, undef, 'other operations' );

# hostile data
$pref{itemBarcodeInputFilter} = '';
%query = ( barcode => q{a"</script><!--<script><b>}, op => 'cud-checkin' );
$html  = output_for( method => 'POST' );
is( scalar( () = $html =~ m{</script>}g ), 2, 'data cannot close its script element' );
unlike( $html, qr{<!--|<b>}, 'no raw markup' );
is( data_for( method => 'POST' )->{scannedBarcode}, q{a"</script><!--<script><b>}, 'value survives' );

{
    no warnings 'once';
    *FakeCheckout::item            = sub { bless {}, 'FakeItem' };
    *FakeCheckout::onsite_checkout = sub { 0 };
    *FakeItem::barcode             = sub { 'B9' };
}
sub circ { $plugin->after_circ_action( { action => $_[0], payload => { checkout => bless( {}, 'FakeCheckout' ) } } ) }
%query = ();
circ('checkin');
Koha::Cache::Memory::Lite->flush;    # anything on the page may do this
is_deeply( data_for()->{events}, [ { action => 'secure', barcode => 'B9' } ], 'events survive a cache flush' );
is_deeply(
    data_for( method => 'POST' )->{events}, [ { action => 'secure', barcode => 'B9' } ],
    'and reading the request'
);

$requests = 0;
data_for( script => '/intranet/circ/circulation.pl', method => 'POST' );
data_for( method => 'GET' );
is( $requests, 0, 'no request object unless the barcode is needed' );

# 26.11 replaced the checkin page: unsecuring there without ever securing again
# would be worse than doing nothing.
# Pretending to be 26.x here: the policy module the nonce comes from may not
# exist in the Koha running the test.
{
    no strict 'refs';
    no warnings 'redefine';
    *{"${class}::_csp_nonce"} = sub { '' };
}
$pref{Version} = '26.0501000';
ok( !exists data_for()->{unsupported}, '26.05 is supported' );
for my $version (qw( 26.1100000 26.1200001 )) {
    $pref{Version} = $version;
    delete $ENV{PADLOCKER_EVENTS};
    %query = ();
    circ('checkout');
    is_deeply( $plugin->events, [], "$version: nothing recorded" );
    my $data = data_for( method => 'POST' );
    is_deeply( [ sort keys %$data ], [qw(strings unsupported)], "$version: the client only gets the warning" );
    ok( $data->{unsupported}, "$version: flagged" );
}
delete $pref{Version};

is( $plugin->api_namespace, 'padlocker' );
ok( $plugin->static_routes->{'/js/padlocker.js'}, 'client script has a static route' );
is_deeply(
    [ map {"$_->{in}:$_->{name}"} @{ $plugin->static_routes->{'/js/padlocker.js'}{get}{parameters} // [] } ],
    ['query:v'], 'the cache-busting parameter is declared'
);
ok( -f $plugin->bundle_path . '/js/padlocker.js', 'client script exists' );

done_testing();
