/// `4m` from 240000 — the compact age Home rows and the Agent header share.
/// Null when the host sent no age (runners with no `turn` send no `turnAgeMs`): draw nothing.
String? ageLabel(int? milliseconds) {
  if (milliseconds == null) return null;
  final seconds = milliseconds ~/ 1000;
  if (seconds < 60) return '${seconds}s';
  final minutes = seconds ~/ 60;
  if (minutes < 60) return '${minutes}m';
  return '${minutes ~/ 60}h';
}
