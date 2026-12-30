use Modern::Perl;
use Test::More;
use Path::Tiny qw(path);
use C4::Context;

# The client script recognises parts of Koha's own pages by id and class. If a
# Koha upgrade changes one, items could silently stop being secured: run this
# against the new version first.
my $templates = path( C4::Context->config('intrahtdocs') )->child('prog/en');

my %markers = (
    'modules/circ/returns.tt' => [
        qw(ret_notissued ret_blocked ret_datacorrupt ret_withdrawn),
        'id="wrong-branch-modal"',
        'id="circ_returns_checkin"',
    ],
    'modules/circ/circulation.tt'         => [ 'id="barcode"', 'id="circ_circulation_issue"' ],
    'includes/checkin-search-box.inc'     => ['id="ret_barcode"'],
    'includes/renew-search-box.inc'       => ['id="ren_barcode"'],
    'includes/patron-search-box.inc'      => ['id="findborrower"'],
    'includes/catalogue-search-box.inc'   => ['id="search-form"'],
    'includes/cataloging-search.inc'      => ['id="cat_search"'],
);

for my $file ( sort keys %markers ) {
    my $source = $templates->child($file)->slurp_utf8;
    like( $source, qr/\Q$_\E/, "$file still has $_" ) for @{ $markers{$file} };
}

done_testing();
