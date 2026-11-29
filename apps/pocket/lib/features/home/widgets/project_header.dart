import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/state_shapes.dart';
import '../../shared/age_label.dart';
import '../../shared/back_glyph.dart';
import '../../shared/tilde_path.dart';
import '../home_summary.dart';
import '../project_presentation.dart';

/// `‹  CNVS  vps` plus the one-sentence answer beneath it.
/// Naming the host once in the title replaces a badge on every row (ADR-3). The caret is the way
/// back to the project index.
class ProjectHeader extends StatelessWidget {
  const ProjectHeader({
    required this.project,
    required this.summary,
    required this.onBack,
    this.onAskAgain,
    super.key,
  });

  /// The same value a switcher row is built from, so the title and the sheet that
  /// changes it can never disagree about what this project is called.
  final ProjectPresentation project;

  final HomeSummary summary;

  /// Back to the project index.
  final VoidCallback onBack;

  /// Menanyakan ulang ke setiap host. Hanya dipakai ketika [ProjectPresentation.isStale],
  /// jadi ia null di pemanggil yang tidak punya jalan untuk itu.
  final VoidCallback? onAskAgain;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Padding(
      padding: const EdgeInsets.only(left: 20, right: 20, top: 22),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _title(context, t),
          if (project.path.isNotEmpty || project.host.isNotEmpty) ...[
            const SizedBox(height: 6),
            _meta(t),
          ],
          if (!summary.isEmpty) ...[const SizedBox(height: 10), _summary(t)],
          if (project.isStale) ...[
            SizedBox(height: summary.isEmpty ? 9 : 6),
            _unreachable(context, t),
          ],
        ],
      ),
    );
  }

  /// The host stopped answering, so everything below this is a memory.
  /// Keeps the rows, since an emptying fleet reads as lost work (R-9), and says they are old, since
  /// a frozen fleet reads as up to date. The age is measured from `FleetStore.lastHeardFrom`, never
  /// estimated; the wordless form is the fallback for a null silence, because `0s` would read as
  /// "just spoke". Not amber: a quiet machine asks the operator for nothing.
  Widget _unreachable(BuildContext context, AppTokens t) {
    final age = ageLabel(project.silence?.inMilliseconds);
    final ask = onAskAgain;
    // The rows below stay, dimmed: an empty screen would hide what was there (DESIGN.md §8).
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: StateCapsule(
        icon: Icons.cloud_off_outlined,
        words: age == null ? 'Not answering · showing what it last said' : 'Not answering · last heard $age ago',
        action: ask == null ? null : (label: 'Try again', onTap: ask),
      ),
    );
  }

  Widget _title(BuildContext context, AppTokens t) {
    final row = Row(
      crossAxisAlignment: CrossAxisAlignment.baseline,
      textBaseline: TextBaseline.alphabetic,
      mainAxisSize: MainAxisSize.min,
      children: [
        Flexible(
          child: Text(
            project.label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            // Serif, like every persona and runner name below it: the project is the
            // thing those agents belong to, and it used to be the one heading on Home
            // set in the UI face — read as a different app's title bar (2026-08-27).
            style: t.serif.copyWith(
              fontSize: 27,
              fontWeight: FontWeight.w600,
              letterSpacing: -0.5,
              color: t.text,
            ),
          ),
        ),
      ],
    );

    return Row(
      children: [
        // Chip, bukan glyph telanjang: ini satu-satunya jalan keluar dari layar ini, dan
        // `agent_header.dart` sudah belajar mahal bahwa jalan keluar yang tidak berukuran
        // kontrol adalah jalan keluar yang terlewat.
        BackGlyph(onTap: onBack, label: 'Back to projects'),
        const SizedBox(width: 10),
        Expanded(child: row),
      ],
    );
  }

  /// Two spans, one line. The amber half is the request; the muted half is context.
  /// Where, and on which machine — the two facts that keep two same-named projects
  /// apart (R-10, `issues/11`), in the mono the rest of the app uses for paths. The
  /// host is its own word so it still reads when the path is long, and is printed only
  /// when a second machine makes it mean something (`hostQualifier`).
  Widget _meta(AppTokens t) {
    final style = t.mono.copyWith(fontSize: 11.5, color: t.muted);
    return Row(
      children: [
        if (project.path.isNotEmpty)
          Flexible(
            child: Text(tildePath(project.path), maxLines: 1, overflow: TextOverflow.ellipsis, style: style),
          ),
        if (project.path.isNotEmpty && project.host.isNotEmpty)
          Text(' · ', style: style.copyWith(color: t.faint)),
        if (project.host.isNotEmpty) Text(project.host, style: style),
      ],
    );
  }

  Widget _summary(AppTokens t) => Text.rich(
    TextSpan(
      children: [
        if (summary.waiting.isNotEmpty)
          TextSpan(
            text: summary.waiting,
            style: TextStyle(color: t.waiting, fontWeight: FontWeight.w500),
          ),
        if (summary.waiting.isNotEmpty && summary.rest.isNotEmpty)
          const TextSpan(text: ' '),
        if (summary.rest.isNotEmpty) TextSpan(text: summary.rest),
      ],
    ),
    style: t.ui.copyWith(fontSize: 13, color: t.muted),
  );
}
