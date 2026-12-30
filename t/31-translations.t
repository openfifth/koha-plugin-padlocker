use Modern::Perl;
use utf8;
use Test::More;
use JSON::MaybeXS qw(decode_json);
use Path::Tiny qw(path);

my $plugin_dir = $ENV{KOHA_PLUGIN_DIR} || '.';
unshift @INC, $plugin_dir;

use_ok('Koha::Plugin::Com::OpenFifth::PadLocker');
my $plugin = Koha::Plugin::Com::OpenFifth::PadLocker->new( { enable_plugins => 1 } );

my $i18n = path($plugin_dir)->child('Koha/Plugin/Com/OpenFifth/PadLocker/i18n');
my $en   = decode_json( $i18n->child('en.json')->slurp_raw );
my $fr   = decode_json( $i18n->child('fr-FR.json')->slurp_raw );

is_deeply( [ sort keys %$fr ], [ sort keys %$en ], 'fr-FR has every key' );
is( $plugin->strings('fr-CA')->{activate}, 'Activer',  'French variants get French' );
is( $plugin->strings('fr-FR')->{status_connected}, 'Connectée', 'accents survive' );
is( $plugin->strings('de-DE')->{activate}, 'Activate', 'unknown language gets English' );
is( $plugin->strings(undef)->{activate},   'Activate', 'no language gets English' );
ok( !( grep { !length } values %$fr ), 'no empty strings' );

done_testing();
