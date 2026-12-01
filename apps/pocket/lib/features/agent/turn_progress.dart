import '../../models/conversation.dart';

enum ProgressState { done, now, next }

/// The four generic phases, used when the agent keeps no plan of its own.
enum Phase {
  reading('Reading'),
  changing('Changing'),
  testing('Testing'),
  summing('Summing up');

  const Phase(this.label);
  final String label;
}

class ProgressStep {
  const ProgressStep(this.label, this.state);
  final String label;
  final ProgressState state;
}

/// One tool call as Chat shows it when the operator opens a turn's work: `Read  a.dart`.
class WorkStep {
  const WorkStep({required this.verb, required this.target, this.additions, this.deletions, this.failed = false});

  /// `Read`, `Edit`, `Run`: what kind of work, said the same way for every runner.
  final String verb;

  /// What it touched: a file name, a command, a query.
  final String target;
  final int? additions;
  final int? deletions;
  final bool failed;

  static WorkStep of(ToolCallPart part) => WorkStep(
        verb: _verbs[part.kind]?.$1 ?? (part.toolName.isEmpty ? 'Tool' : part.toolName),
        target: _target(part),
        additions: part.additions,
        deletions: part.deletions,
        failed: part.status == 'failed',
      );

  /// What a running tool is doing now, for the live line: `Running flutter test`.
  static String doing(ToolCallPart part) {
    final verb = _verbs[part.kind]?.$2 ?? 'Working';
    final target = _target(part);
    return target.isEmpty ? verb : '$verb $target';
  }

  static const Map<String, (String, String)> _verbs = {
    'read': ('Read', 'Reading'),
    'edit': ('Edit', 'Editing'),
    'delete': ('Delete', 'Deleting'),
    'move': ('Move', 'Moving'),
    'search': ('Search', 'Searching'),
    'execute': ('Run', 'Running'),
    'think': ('Think', 'Thinking'),
    'fetch': ('Fetch', 'Fetching'),
  };

  /// A path is named by its file; a command or query stays as written.
  static String _target(ToolCallPart part) {
    final title = part.title.trim();
    final pathLike = part.kind == 'read' || part.kind == 'edit' || part.kind == 'delete' || part.kind == 'move';
    if (!pathLike || title.contains(' ')) return title;
    final slash = title.lastIndexOf('/');
    return slash < 0 || slash == title.length - 1 ? title : title.substring(slash + 1);
  }
}

/// Chat's one progress signal for a turn: the agent's plan, else the generic phases.
///
/// Derived from the turn alone, so it rebuilds the same after the app resumes.
class TurnProgress {
  const TurnProgress._(
    this.steps, {
    required this.fromPlan,
    required this.phase,
    required this.count,
    required this.startedAt,
    required this.work,
    required this.doing,
    this.took,
  });

  final List<ProgressStep> steps;
  final bool fromPlan;

  /// The phase reached; meaningful only when [fromPlan] is false.
  final Phase phase;

  /// What the summary line counts: plan entries, else tool steps.
  final int count;

  /// Null while the turn runs.
  final Duration? took;

  /// When the turn began, for the live line's clock.
  final DateTime startedAt;

  /// Every tool call of the turn, oldest first: what opening the summary shows.
  final List<WorkStep> work;

  /// What the agent is doing right now, in a few words: the running tool, else the plan's
  /// current entry, else the phase.
  final String doing;

  static final RegExp _testCommand =
      RegExp(r'\b(test|tests|spec|pytest|jest|vitest|lint|analy[sz]e)\b', caseSensitive: false);

  static TurnProgress of(Turn turn, {Phase floor = Phase.reading}) {
    final open = turn.isOpen;
    final ended = turn.endedAt;
    final took = ended != null && ended.isAfter(turn.startedAt) ? ended.difference(turn.startedAt) : null;
    final plan = turn.parts.whereType<PlanUpdatePart>().lastOrNull;
    final calls = turn.parts.whereType<ToolCallPart>().toList();
    final tools = calls.length;
    final work = [for (final c in calls) WorkStep.of(c)];
    final running = calls.where((c) => c.isOpen).lastOrNull;

    if (plan != null && plan.entries.isNotEmpty) {
      final steps = _planSteps(plan.entries, open: open);
      final now = steps.where((s) => s.state == ProgressState.now).firstOrNull;
      return TurnProgress._(steps,
          fromPlan: true,
          phase: floor,
          count: plan.entries.length,
          took: took,
          startedAt: turn.startedAt,
          work: work,
          doing: running != null ? WorkStep.doing(running) : now?.label ?? floor.label);
    }

    final reached = <Phase>{};
    for (final part in turn.parts) {
      final phase = _phaseOf(part);
      if (phase != null) reached.add(phase);
    }
    final last = turn.parts.lastOrNull;
    if (last is AssistantTextPart || !open && reached.isNotEmpty) reached.add(Phase.summing);
    final top = [floor, ...reached].reduce((a, b) => a.index >= b.index ? a : b);
    reached.add(top);

    final steps = <ProgressStep>[
      for (final p in Phase.values)
        if (!open && reached.contains(p))
          ProgressStep(p.label, ProgressState.done)
        else if (open && p == top)
          ProgressStep(p.label, ProgressState.now)
        else if (open && p.index < top.index && reached.contains(p))
          ProgressStep(p.label, ProgressState.done)
        else if (open && p.index > top.index)
          ProgressStep(p.label, ProgressState.next),
    ];
    return TurnProgress._(steps,
        fromPlan: false,
        phase: top,
        count: tools,
        took: took,
        startedAt: turn.startedAt,
        work: work,
        doing: running != null ? WorkStep.doing(running) : top.label);
  }

  static Phase? _phaseOf(Part part) => switch (part) {
        ToolCallPart(:final kind) when kind == 'edit' || kind == 'delete' || kind == 'move' => Phase.changing,
        ToolCallPart(:final kind, :final title) when kind == 'execute' && _testCommand.hasMatch(title) =>
          Phase.testing,
        ToolCallPart() => Phase.reading,
        _ => null,
      };

  static List<ProgressStep> _planSteps(List<PlanEntry> entries, {required bool open}) {
    if (!open) return [for (final e in entries) ProgressStep(e.content, ProgressState.done)];
    // A plan with nothing marked in progress is still being worked: the first open entry is.
    final anyNow = entries.any((e) => e.status == PlanStatus.inProgress);
    final firstOpen = entries.indexWhere((e) => e.status != PlanStatus.completed);
    return [
      for (var i = 0; i < entries.length; i++)
        ProgressStep(
          entries[i].content,
          switch (entries[i].status) {
            PlanStatus.completed => ProgressState.done,
            PlanStatus.inProgress => ProgressState.now,
            PlanStatus.pending => !anyNow && i == firstOpen ? ProgressState.now : ProgressState.next,
          },
        ),
    ];
  }
}
