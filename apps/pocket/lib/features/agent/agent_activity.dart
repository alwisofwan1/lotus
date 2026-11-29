import '../../models/cell.dart';

/// The state word in the header's status line — `needs you`, `working`, `idle`.
/// A word per state, not just a colour, so the state never rests on colour alone.
String stateLabel(Cell cell) {
  if (cell.needsInput) return 'needs you';
  if (!cell.turnKnown) return cell.neverAsks ? 'never asks' : 'state unknown';
  if (cell.isIdle) return 'idle';
  return 'working';
}

/// The same phrase at the end of the transcript, only while the agent is working.
/// Null otherwise: `needs you` is already the header's amber, and claiming activity
/// for an idle or unknown turn would be a claim the app cannot support.
String? liveLabel(Cell cell) {
  if (cell.needsInput || !cell.turnKnown || cell.isIdle) return null;
  final doing = cell.lastOutputPreview ?? cell.turn;
  if (doing == null || doing.trim().isEmpty) return null;
  return '${cell.title.toLowerCase()} · $doing';
}
