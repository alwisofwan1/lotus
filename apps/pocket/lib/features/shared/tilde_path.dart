/// `/Users/op/code/lotus` as `~/code/lotus`: the phone has no business knowing whose home
/// directory it is. Shared so two screens cannot diverge on the rule.
String tildePath(String path) {
  final match = RegExp(r'^/(Users|home)/[^/]+(/.*)?$').firstMatch(path);
  return match == null ? path : '~${match.group(2) ?? ''}';
}
