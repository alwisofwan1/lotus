import '../../models/cell.dart';
import '../shared/age_label.dart';

/// How one row of Home reads, derived from a [Cell] with no widget involved so the rules
/// are testable as values. Colour and size are the widget's job.
class CellPresentation {
  const CellPresentation({
    required this.name,
    required this.runner,
    required this.state,
    required this.detail,
    required this.detailIsMono,
    required this.emphasised,
  });

  /// Persona name, never the pane id — the operator thinks "Atlas", not `cell-7f3a`.
  final String name;

  /// The runner, rendered small and mono — the host's own name for it (`acme`,
  /// `Claude`) when it sends one, else the family (`claude`, `codex`).
  ///
  /// The desktop's node header prints the same string, and that is the point: the two
  /// screens were describing one cell with two different words.
  final String runner;

  /// The uppercase status word: `waiting`, `running`, `unknown`, `error`, or
  /// whatever else the host reports.
  final String state;

  /// The second line. Empty when there is genuinely nothing to say — the widget
  /// then draws no line at all rather than an empty one that still takes height.
  final String detail;

  /// Whether [detail] is machine output (mono) or the agent's own words (sans):
  /// mono is what it did, prose is what it said.
  final bool detailIsMono;

  /// The one row allowed to shout: bigger name, full-strength text, amber mark and
  /// state. True only for a cell actually waiting on the operator (`MVP.md` §2).
  final bool emphasised;

  factory CellPresentation.of(Cell cell) {
    final waiting = cell.needsInput;
    return CellPresentation(
      name: cell.title,
      runner: cell.runner,
      state: _state(cell),
      detail: _detail(cell),
      // A waiting cell's detail is the question it is asking; everyone else's is
      // status output.
      detailIsMono: !waiting,
      emphasised: waiting,
    );
  }

  /// The word at the row's right edge, in the operator's vocabulary.
  /// `needs you` says who it waits for; `quiet` (not `unknown`) matches `HomeSummary` and avoids an
  /// alarming label on every Codex row. Other host-named turns pass through.
  static String _state(Cell cell) {
    if (cell.needsInput) return 'needs you';
    if (!cell.turnKnown) return 'quiet';
    return cell.turn!;
  }

  static String _detail(Cell cell) {
    // A cell that can never ask explains its own silence, because silence from this
    // runner means something different than silence from a Claude cell.
    if (!cell.turnKnown && cell.neverAsks) {
      final quiet = ageLabel(cell.turnAgeMs);
      return quiet == null ? 'never asks' : 'never asks · quiet $quiet';
    }
    // A waiting cell's line is its question (the preview *is* the prompt then); for
    // everyone else the ask outranks the tail — `explain the uncommitted changes` tells
    // the operator more than `❯ ` or the last test name ever will.
    final headline = cell.headline;
    if (!cell.needsInput && headline != null && headline.isNotEmpty) return headline;
    final preview = cell.lastOutputPreview;
    if (preview != null && preview.isNotEmpty) return preview;
    // No output to quote, but the host sent an age: `idle 12m` / `quiet 4m` fills the second line.
    // Still empty with no age, since an invented line would be a placeholder.
    final age = ageLabel(cell.turnAgeMs);
    return age == null ? '' : '${_state(cell)} $age';
  }
}
