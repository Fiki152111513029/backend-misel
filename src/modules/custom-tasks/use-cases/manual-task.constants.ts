/**
 * What a manual run is called in All Tasks and in the RCS order id.
 *
 * Short because the order id is this followed by %Y%m%d%H%M%S, and a long
 * prefix buys nothing: the route is in the row beside it. Fixed rather
 * than derived from the route so manual runs can be picked out of the
 * history at a glance, and so two sent in the same second still differ.
 *
 * In its own file because the repository filters on it as well as the use
 * case writing it — and those two have to agree or the Manual Task page
 * lists nothing.
 */
export const MANUAL_CODE = 'MNL';
