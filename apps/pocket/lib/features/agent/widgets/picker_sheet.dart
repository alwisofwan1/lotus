import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// The sheet the prompt box's pickers (`/`, `@`) grow up out of: same width as the box,
/// a list, and a footer. One widget, so every picker reads as the same thing.
class PickerSheet extends StatelessWidget {
  const PickerSheet({
    required this.listKey,
    required this.itemCount,
    required this.itemBuilder,
    required this.footLeft,
    required this.footRight,
    this.header,
    this.empty,
    super.key,
  });

  final Key listKey;
  final int itemCount;
  final IndexedWidgetBuilder itemBuilder;
  final String footLeft;
  final String footRight;

  /// Above the list, e.g. the folder being shown.
  final Widget? header;

  /// Shown instead of the list and footer when [itemCount] is 0.
  final Widget? empty;

  static const double maxListHeight = 312;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final foot = t.mono.copyWith(fontSize: 12, color: t.muted);
    return Container(
      margin: const EdgeInsets.fromLTRB(8, 0, 8, 6),
      decoration: BoxDecoration(
        color: t.raise,
        borderRadius: context.shape.radius(ShapeRole.block),
        border: Border.all(color: t.lineStrong),
        boxShadow: [BoxShadow(color: t.shadow, blurRadius: 32, offset: const Offset(0, 14))],
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ?header,
          if (itemCount == 0)
            Padding(padding: const EdgeInsets.all(16), child: empty ?? const SizedBox.shrink())
          else ...[
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: maxListHeight),
              child: ListView.builder(
                key: listKey,
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(6, 4, 6, 6),
                itemCount: itemCount,
                itemBuilder: itemBuilder,
              ),
            ),
            DecoratedBox(
              decoration: BoxDecoration(border: Border(top: BorderSide(color: t.line))),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
                child: Row(
                  children: [
                    Flexible(child: Text(footLeft, style: foot, overflow: TextOverflow.ellipsis)),
                    const SizedBox(width: 12),
                    Text(footRight, style: foot),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// One picker row: an optional mark, a mono name with the matched letters in magenta, and a
/// grey detail after it. A section title above it when [section] is set.
class PickerRow extends StatelessWidget {
  const PickerRow({
    required this.rowKey,
    required this.name,
    required this.detail,
    required this.semantics,
    required this.onTap,
    this.at = -1,
    this.length = 0,
    this.mark,
    this.section,
    this.detailFromEnd = false,
    super.key,
  });

  final Key rowKey;
  final String name;
  final String detail;
  final String semantics;
  final VoidCallback onTap;

  /// Where the match sits in [name]; -1 for none.
  final int at;
  final int length;

  /// A narrow column before the name, e.g. `M` or `▸`. Null leaves no column at all.
  final String? mark;
  final String? section;

  /// Cut [detail] at its start, so a long folder keeps its last part.
  final bool detailFromEnd;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final nameStyle = t.mono.copyWith(fontSize: 14, fontWeight: FontWeight.w500, color: t.text);
    final magenta = context.terminalPalette[TermRole.magenta];
    final matched = at >= 0 && at + length <= name.length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (section case final section?)
          Padding(
            padding: const EdgeInsets.fromLTRB(10, 10, 10, 4),
            child: Text(section.toUpperCase(), style: t.mono.copyWith(fontSize: 11, letterSpacing: 0.66, color: t.muted)),
          ),
        Semantics(
          button: true,
          label: semantics,
          excludeSemantics: true,
          child: InkWell(
            key: rowKey,
            onTap: onTap,
            borderRadius: context.shape.radius(ShapeRole.key),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: kMinHitTarget),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.baseline,
                  textBaseline: TextBaseline.alphabetic,
                  children: [
                    if (mark case final mark?)
                      SizedBox(
                        width: 18,
                        child: Text(mark, style: t.mono.copyWith(fontSize: 12, color: t.muted)),
                      ),
                    Flexible(
                      flex: 0,
                      child: Text.rich(
                        matched
                            ? TextSpan(children: [
                                TextSpan(text: name.substring(0, at)),
                                TextSpan(text: name.substring(at, at + length), style: TextStyle(color: magenta)),
                                TextSpan(text: name.substring(at + length)),
                              ])
                            : TextSpan(text: name),
                        style: nameStyle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(child: _detail(t)),
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _detail(AppTokens t) {
    final style = t.ui.copyWith(fontSize: 13, color: t.muted);
    if (!detailFromEnd) return Text(detail, maxLines: 1, overflow: TextOverflow.ellipsis, style: style);
    // A folder keeps its last part (`…/features/home`): that is the part that tells two apart.
    return LayoutBuilder(builder: (context, box) {
      final mono = t.mono.copyWith(fontSize: 12, color: t.muted);
      var shown = detail;
      while (shown.length > 1 && _width(shown, mono) > box.maxWidth) {
        final cut = shown.indexOf('/', shown.startsWith('…') ? 2 : 1);
        shown = cut < 0 ? '…${shown.substring(shown.length ~/ 2)}' : '…${shown.substring(cut)}';
        if (_width(shown, mono) <= box.maxWidth) break;
        if (cut < 0) break;
      }
      return Text(shown, maxLines: 1, overflow: TextOverflow.clip, style: mono);
    });
  }

  static double _width(String text, TextStyle style) =>
      (TextPainter(text: TextSpan(text: text, style: style), textDirection: TextDirection.ltr, maxLines: 1)..layout()).width;
}
