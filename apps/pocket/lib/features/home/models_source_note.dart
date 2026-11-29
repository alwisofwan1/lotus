import 'widgets/spawn_controls.dart';

/// The line under the Model list: where the list came from, and how old it is.
/// Null when the host did not say, so an older host draws nothing rather than a guess.
String? modelsSourceNote(SpawnRunner runner, {DateTime? now}) {
  switch (runner.modelsSource) {
    case 'lotus':
      return 'Built into Lotus on this machine';
    case 'claude':
      final asOf = runner.modelsAsOf;
      if (asOf == null) return 'From Claude on this machine';
      final age = (now ?? DateTime.now()).difference(DateTime.fromMillisecondsSinceEpoch(asOf * 1000));
      return 'From Claude on this machine · read ${_ago(age)}';
    case 'codex-cache':
      final asOf = runner.modelsAsOf;
      if (asOf == null) return 'From Codex on this machine';
      final age = (now ?? DateTime.now()).difference(DateTime.fromMillisecondsSinceEpoch(asOf * 1000));
      return 'From Codex on this machine · updated ${_ago(age)}';
    default:
      return null;
  }
}

String _ago(Duration d) {
  if (d.inMinutes < 1) return 'just now';
  if (d.inHours < 1) return '${d.inMinutes} min ago';
  if (d.inDays < 1) return '${d.inHours} h ago';
  return d.inDays == 1 ? '1 day ago' : '${d.inDays} days ago';
}
