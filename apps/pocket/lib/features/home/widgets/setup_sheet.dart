import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../../models/bootstrap.dart';
import '../../shared/glyphs.dart';
import '../../shared/runner_mark.dart';
import '../../shared/state_shapes.dart';
import '../../shared/tactile.dart';
import '../../shared/tilde_path.dart';
import '../models_source_note.dart';
import '../permission_words.dart';
import '../runner_description.dart';
import '../spawn_choice.dart';
import 'sheet_steps.dart';
import 'spawn_controls.dart';
import 'summon_controls.dart';

/// The one Setup sheet: agent, model, thinking, permission, then where. Every change
/// applies at once through [onChanged]; Done only closes (`DESIGN.md` §8).
///
/// [loading] is true while the list is the built-in fallback, before a machine answered.
Future<void> showSetupSheet(
  BuildContext context, {
  required List<SpawnRunner> runners,
  required String projectPath,
  required SpawnChoice current,
  required ValueChanged<SpawnChoice> onChanged,
  bool loading = false,
}) =>
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (context) => SetupSheet(
        runners: runners,
        projectPath: projectPath,
        current: current,
        onChanged: onChanged,
        loading: loading,
      ),
    );

class SetupSheet extends StatefulWidget {
  const SetupSheet({
    required this.runners,
    required this.projectPath,
    required this.current,
    required this.onChanged,
    this.loading = false,
    super.key,
  });

  final List<SpawnRunner> runners;
  final String projectPath;
  final SpawnChoice current;
  final ValueChanged<SpawnChoice> onChanged;
  final bool loading;

  /// Agents shown as tiles; the rest are one step deeper, under All agents.
  static const int tiles = 3;

  /// Past this many agents the full list gets a search field.
  static const int searchFrom = 7;

  @override
  State<SetupSheet> createState() => _SetupSheetState();
}

class _SetupSheetState extends State<SetupSheet> {
  late SpawnChoice _choice = widget.current;

  /// Each agent's setup from this sheet, so switching away and back keeps it.
  late final Map<String, SpawnChoice> _kept = {widget.current.runner.id: widget.current};
  bool _all = false;
  String _query = '';
  String _modelQuery = '';

  /// The models matching the search, by name or id.
  List<RunnerModel> get _shownModels {
    final q = _modelQuery.trim().toLowerCase();
    if (q.isEmpty) return _runner.models;
    return _runner.models.where((m) => '${m.label} ${m.id}'.toLowerCase().contains(q)).toList(growable: false);
  }

  Widget _search(AppTokens t, String hint, ValueChanged<String> onChanged) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: TextField(
          onChanged: onChanged,
          decoration: InputDecoration(
            hintText: hint,
            isDense: true,
            prefixIcon: Icon(Icons.search, size: 20, color: t.muted),
            border: OutlineInputBorder(borderRadius: context.shape.radius(ShapeRole.field)),
          ),
        ),
      );

  SpawnRunner get _runner => _choice.runner;

  void _set(SpawnChoice next) {
    setState(() => _choice = next);
    _kept[next.runner.id] = next;
    widget.onChanged(next);
  }

  void _pickRunner(SpawnRunner runner) {
    Tactile.chose();
    if (runner.id != _runner.id) _set(_kept[runner.id]?.rebound(runner) ?? SpawnChoice.resting(runner));
    setState(() {
      _all = false;
      _query = '';
      _modelQuery = '';
    });
  }

  /// The first installed agents in the host's order, with the chosen one always among them.
  List<SpawnRunner> get _tileRunners {
    final first = widget.runners.where((r) => r.installed).take(SetupSheet.tiles).toList();
    if (!first.any((r) => r.id == _runner.id) && first.isNotEmpty) first[first.length - 1] = _runner;
    return first;
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Container(
      decoration: BoxDecoration(
        color: t.bg,
        border: Border(top: BorderSide(color: t.lineStrong)),
        borderRadius: BorderRadius.vertical(top: Radius.circular(context.shape[ShapeRole.sheetLarge])),
      ),
      constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.86),
      child: SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _grip(t),
            Flexible(
              child: SheetSteps(
                depth: _all ? 1 : 0,
                child: _all ? _allAgents(t) : _setup(t),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _grip(AppTokens t) => Center(
        child: Container(
          width: 34,
          height: 4,
          margin: const EdgeInsets.only(top: 10, bottom: 6),
          decoration: BoxDecoration(color: t.lineStrong, borderRadius: context.shape.radius(ShapeRole.tag)),
        ),
      );

  Widget _setup(AppTokens t) => Column(
        key: const ValueKey('setup'),
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _head(t, 'Setup'),
          Flexible(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  _h(t, 'Agent'),
                  Row(
                    children: [
                      for (final (i, r) in _tileRunners.indexed) ...[
                        if (i > 0) const SizedBox(width: 8),
                        Expanded(child: _tile(t, r)),
                      ],
                    ],
                  ),
                  if (widget.runners.length > _tileRunners.length) _allRow(t),
                  ..._tuning(t),
                  ..._where(t),
                ],
              ),
            ),
          ),
          _foot(t),
        ],
      );

  Widget _head(AppTokens t, String title, {VoidCallback? onBack}) => Padding(
        padding: EdgeInsets.fromLTRB(onBack == null ? 20 : 4, 0, 12, 4),
        child: Row(
          children: [
            if (onBack != null)
              Semantics(
                button: true,
                label: 'Back to setup',
                child: InkWell(
                  onTap: onBack,
                  customBorder: const CircleBorder(),
                  child: SizedBox.square(
                    dimension: kMinHitTarget,
                    child: Center(child: Chevron(color: t.dim, direction: ChevronDirection.left, size: 13)),
                  ),
                ),
              ),
            Expanded(
              child: Text(title, style: t.ui.copyWith(fontSize: 17, fontWeight: FontWeight.w600, color: t.text)),
            ),
            if (onBack == null)
              StatePill(action: (label: 'Done', onTap: () => Navigator.of(context).pop())),
          ],
        ),
      );

  Widget _h(AppTokens t, String text) => Padding(
        padding: const EdgeInsets.only(top: 18, bottom: 8, left: 4),
        child: Text(text, style: t.ui.copyWith(fontSize: 13, fontWeight: FontWeight.w500, color: t.muted)),
      );

  Widget _mark(AppTokens t, SpawnRunner r, double size) => RunnerMarkGlyph(
        agentType: r.isCustom ? r.label : r.id,
        color: brandColorFor(r.id, Theme.of(context).brightness) ?? t.dim,
        size: size,
      );

  Widget _tile(AppTokens t, SpawnRunner r) {
    final on = r.id == _runner.id;
    return Semantics(
      button: true,
      selected: on,
      label: 'Agent ${r.label}',
      child: Material(
        color: t.raise,
        shape: RoundedRectangleBorder(
          borderRadius: context.shape.radius(ShapeRole.card),
          side: BorderSide(color: on ? t.text : t.line, width: on ? 1.5 : 1),
        ),
        child: InkWell(
          onTap: () => _pickRunner(r),
          customBorder: RoundedRectangleBorder(borderRadius: context.shape.radius(ShapeRole.card)),
          child: ExcludeSemantics(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 6),
              child: Column(
                children: [
                  SizedBox.square(dimension: 30, child: Center(child: _mark(t, r, 22))),
                  const SizedBox(height: 6),
                  Text(
                    r.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: t.ui.copyWith(fontSize: 13, color: on ? t.text : t.dim),
                  ),
                  if (r.signedOut) Text('Sign in', style: t.ui.copyWith(fontSize: 11, color: t.muted)),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _allRow(AppTokens t) => InkWell(
        onTap: () {
          Tactile.chose();
          setState(() => _all = true);
        },
        borderRadius: context.shape.radius(ShapeRole.card),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: kMinHitTarget),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 10),
            child: Row(
              children: [
                Expanded(child: Text('All agents', style: t.ui.copyWith(fontSize: 15, color: t.dim))),
                Text('${widget.runners.length}', style: t.ui.copyWith(fontSize: 15, color: t.muted)),
                const SizedBox(width: 6),
                Chevron(color: t.muted, direction: ChevronDirection.right, size: 11),
              ],
            ),
          ),
        ),
      );

  List<Widget> _tuning(AppTokens t) => [
        if (_runner.models.isNotEmpty) ...[
          _h(t, 'Model'),
          if (_runner.models.length >= SetupSheet.searchFrom) _search(t, 'Search models', (v) => setState(() => _modelQuery = v)),
          _models(t),
          if (modelsSourceNote(_runner) case final note?) _note(t, note),
        ],
        if (_runner.headless && _runner.terminal) ...[
          _h(t, 'Runs in'),
          ModelSegment(
            semanticsPrefix: 'Runs in',
            labels: const ['Chat', 'Terminal'],
            selected: _choice.terminal ? 1 : 0,
            onSelect: (i) => _set(_choice.copyWith(terminal: i == 1)),
          ),
          _note(t, 'Chat streams and asks you here. Terminal is the full CLI.'),
        ],
        // Named stops, as on the desktop; the scale is the chosen model's own.
        if (_choice.efforts case final efforts when efforts.isNotEmpty) ...[
          _h(t, 'Thinking'),
          ModelSegment(
            semanticsPrefix: 'Thinking',
            labels: ['auto', ...efforts],
            selected: efforts.indexOf(_choice.effort ?? '') + 1,
            onSelect: (i) => _set(_choice.copyWith(effort: i == 0 ? null : efforts[i - 1])),
          ),
        ],
        if (_runner.permissions.isNotEmpty) ...[
          _h(t, 'Permission'),
          ModelSegment(
            semanticsPrefix: 'Permission',
            labels: _runner.permissions.map((p) => p.label).toList(growable: false),
            selected: _postureIndex,
            onSelect: (i) => _set(_choice.copyWith(posture: _runner.permissions[i].id)),
          ),
          Semantics(liveRegion: true, child: _note(t, _blurb ?? '')),
        ],
      ];

  Widget _note(AppTokens t, String text) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 7, 4, 0),
        child: Text(text, style: t.ui.copyWith(fontSize: 13, height: 18 / 13, color: t.muted)),
      );

  Widget _models(AppTokens t) => Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: t.raise,
          borderRadius: context.shape.radius(ShapeRole.card),
          border: Border.all(color: t.line),
        ),
        child: Column(
          children: [
            for (final (i, m) in _shownModels.indexed) _modelRow(t, m, first: i == 0),
          ],
        ),
      );

  Widget _modelRow(AppTokens t, RunnerModel m, {required bool first}) {
    final on = m.id == _choice.model;
    return Semantics(
      button: true,
      selected: on,
      label: 'Model ${m.label}',
      child: InkWell(
        onTap: () {
          if (on) return;
          Tactile.chose();
          _set(_choice.withModel(m.id));
        },
        child: ExcludeSemantics(
          child: Container(
            constraints: const BoxConstraints(minHeight: kMinHitTarget),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
            decoration: BoxDecoration(border: first ? null : Border(top: BorderSide(color: t.line))),
            child: Row(
              children: [
                Text(m.label, style: t.ui.copyWith(fontSize: 15, fontWeight: FontWeight.w500, color: t.text)),
                if (m.isDefault) ...[
                  const SizedBox(width: 6),
                  Text('default', style: t.ui.copyWith(fontSize: 13, color: t.muted)),
                ],
                const Spacer(),
                AnimatedContainer(
                  duration: AppMotion.of(context, AppMotion.settle),
                  width: 18,
                  height: 18,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(color: on ? t.text : t.lineStrong, width: on ? 5.5 : 1.5),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> _where(AppTokens t) => [
        _h(t, 'Where'),
        if (_runner.profiles.isNotEmpty) ...[
          ModelSegment(
            semanticsPrefix: 'Account',
            labels: ['Auto', ..._runner.profiles.map((p) => p.label)],
            selected: _runner.profiles.indexWhere((p) => p.id == _choice.profile) + 1,
            onSelect: (i) => _set(_choice.copyWith(profile: i == 0 ? null : _runner.profiles[i - 1].id)),
          ),
          const SizedBox(height: 8),
        ],
        if (widget.projectPath.isNotEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
            child: Row(
              children: [
                Icon(Icons.folder_outlined, size: 20, color: t.muted),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    tildePath(widget.projectPath),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: t.mono.copyWith(fontSize: 13, color: t.dim),
                  ),
                ),
              ],
            ),
          ),
      ];

  Widget _foot(AppTokens t) => Container(
        decoration: BoxDecoration(border: Border(top: BorderSide(color: t.line))),
        padding: const EdgeInsets.fromLTRB(20, 10, 20, 10),
        child: Text(
          widget.loading
              ? 'Loading agents · they arrive when your machine answers'
              : '${widget.runners.length} agents · from this machine',
          style: t.ui.copyWith(fontSize: 13, color: t.muted),
        ),
      );

  Widget _allAgents(AppTokens t) {
    final q = _query.trim().toLowerCase();
    final shown = q.isEmpty
        ? widget.runners
        : widget.runners.where((r) => '${r.label} ${runnerDescription(r)}'.toLowerCase().contains(q)).toList();
    return Column(
      key: const ValueKey('all'),
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _head(t, 'Agent', onBack: () => setState(() => _all = false)),
        if (widget.runners.length >= SetupSheet.searchFrom)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
            child: _search(t, 'Search agents', (v) => setState(() => _query = v)),
          ),
        Flexible(
          child: shown.isEmpty
              ? Padding(
                  padding: const EdgeInsets.all(20),
                  child: Text('No agent matches', style: t.ui.copyWith(fontSize: 15, color: t.muted)),
                )
              : ListView.builder(
                  shrinkWrap: true,
                  padding: EdgeInsets.zero,
                  itemCount: shown.length,
                  itemBuilder: (context, i) => _agentRow(t, shown[i]),
                ),
        ),
      ],
    );
  }

  /// A missing agent is drawn dimmed and cannot be picked; a signed-out one says so.
  Widget _agentRow(AppTokens t, SpawnRunner r) {
    final on = r.id == _runner.id;
    final line = !r.installed
        ? 'Not installed on this machine'
        : r.signedOut
            ? 'Sign in on your Mac · ${runnerDescription(r)}'
            : runnerDescription(r);
    return Semantics(
      button: r.installed,
      enabled: r.installed,
      selected: on,
      label: 'Agent ${r.label}, $line',
      child: InkWell(
        onTap: r.installed ? () => _pickRunner(r) : null,
        child: ExcludeSemantics(
          child: Container(
            decoration: BoxDecoration(border: Border(top: BorderSide(color: t.line))),
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
            child: Row(
              children: [
                SizedBox.square(dimension: 36, child: Center(child: Opacity(opacity: r.installed ? 1 : 0.4, child: _mark(t, r, 24)))),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(r.label,
                          style: t.ui.copyWith(fontSize: 15, fontWeight: FontWeight.w500, color: r.installed ? t.text : t.faint)),
                      Text(line, style: t.ui.copyWith(fontSize: 13, color: r.installed ? t.muted : t.faint)),
                    ],
                  ),
                ),
                if (on) Icon(Icons.check, size: 20, color: t.text),
              ],
            ),
          ),
        ),
      ),
    );
  }

  int get _postureIndex {
    final i = _runner.permissions.indexWhere((p) => p.id == _choice.posture);
    return i < 0 ? 0 : i;
  }

  String? get _blurb {
    for (final p in _runner.permissions) {
      if (p.id == _choice.posture) return permissionBlurb(p, gates: _runner.gates, headless: !_choice.terminal);
    }
    return null;
  }
}
