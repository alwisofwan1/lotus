/// How a host's id reads on screen. A real host sends its machine hostname, which at full
/// length squeezed the project name in the Agent header. `.local` (mDNS) is dropped because
/// every machine has it, so it distinguishes nothing (R-10).
String shortHostLabel(String hostId) {
  const suffix = '.local';
  final trimmed = hostId.trim();
  if (trimmed.length <= suffix.length || !trimmed.endsWith(suffix)) return trimmed;
  return trimmed.substring(0, trimmed.length - suffix.length);
}

/// The machine's name where a screen prints it, or empty when it qualifies nothing. The label
/// only keeps two same-named projects apart (R-10); with one paired machine every row would
/// carry the same word. One function so the call sites cannot disagree.
String hostQualifier(String hostLabel, {required int pairedHosts}) =>
    pairedHosts < 2 ? '' : shortHostLabel(hostLabel);

/// What to pre-fill the "name this machine" field with: drop `.local`, keep the first segment
/// before a `-` (`Danas-MacBook-Air.local` → `Danas`). Deliberately not clever; the field is
/// editable when offered, so a bad guess costs one tap.
String suggestedNickname(String hostLabel) {
  final base = shortHostLabel(hostLabel);
  final head = base.split('-').first.trim();
  return head.isEmpty ? base : head;
}
