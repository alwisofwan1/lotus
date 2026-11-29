import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';
import '../../shared/field_glyphs.dart';

/// The dock at the foot of the index: one field to search projects.
/// At the bottom for one-handed thumb reach. No `+` beside it: starting an agent needs a project
/// and the index has none picked, so a `+` would ask via a sheet and save no tap.
class ProjectSearchField extends StatefulWidget {
  const ProjectSearchField({
    required this.query,
    required this.onChanged,
    super.key,
  });

  final String query;
  final ValueChanged<String> onChanged;

  @override
  State<ProjectSearchField> createState() => _ProjectSearchFieldState();
}

class _ProjectSearchFieldState extends State<ProjectSearchField> {
  late final TextEditingController _text = TextEditingController(
    text: widget.query,
  );

  @override
  void didUpdateWidget(ProjectSearchField old) {
    super.didUpdateWidget(old);
    // "Clear search" on the empty state clears the query from outside; the field follows.
    if (widget.query != _text.text) _text.text = widget.query;
  }

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 20),
      child: Container(
        height: 50,
        padding: const EdgeInsets.symmetric(horizontal: 14),
        decoration: BoxDecoration(
          color: t.raise,
          borderRadius: context.shape.radius(ShapeRole.button),
        ),
        child: Row(
          children: [
            SearchGlyph(color: t.faint),
            const SizedBox(width: 10),
            Expanded(child: _field(t)),
            // Hanya saat ada yang bisa dibatalkan. Sebuah silang di field kosong adalah
            // kontrol yang tidak melakukan apa pun, dan aturan itu sudah ditulis di
            // ADR-14 untuk tombol spawn.
            if (widget.query.isNotEmpty) _clear(t),
          ],
        ),
      ),
    );
  }

  Widget _field(AppTokens t) => TextField(
    controller: _text,
    onChanged: widget.onChanged,
    textInputAction: TextInputAction.search,
    style: t.ui.copyWith(fontSize: 14, color: t.text),
    cursorColor: t.waiting,
    cursorWidth: 1.5,
    decoration: InputDecoration(
      isDense: true,
      border: InputBorder.none,
      hintText: 'Search projects',
      hintStyle: t.ui.copyWith(fontSize: 14, color: t.muted),
    ),
  );

  Widget _clear(AppTokens t) => Semantics(
    button: true,
    label: 'Clear search',
    child: InkWell(
      onTap: () {
        _text.clear();
        widget.onChanged('');
      },
      customBorder: const CircleBorder(),
      splashColor: t.line,
      highlightColor: t.line,
      // Kotak sentuhnya penuh setinggi field: 34 di dalam field 50 dengan padding di
      // kedua sisinya, jadi jempol tidak perlu mencari lingkaran 11px.
      child: SizedBox(
        width: 34,
        height: 34,
        child: Center(child: CrossGlyph(color: t.muted)),
      ),
    ),
  );
}
