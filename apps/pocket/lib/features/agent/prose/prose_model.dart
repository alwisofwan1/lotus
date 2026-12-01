import 'package:flutter/foundation.dart';

/// One block of an agent's reply, parsed once and drawn by its own widget.
@immutable
sealed class ProseBlock {
  const ProseBlock();
}

class ParagraphBlock extends ProseBlock {
  const ParagraphBlock(this.inlines);
  final List<ProseInline> inlines;
}

class HeadingBlock extends ProseBlock {
  const HeadingBlock(this.level, this.inlines);

  /// 1 to 6, as written.
  final int level;
  final List<ProseInline> inlines;
}

class ListBlock extends ProseBlock {
  const ListBlock({required this.ordered, required this.items, this.start = 1});
  final bool ordered;
  final int start;
  final List<ListItem> items;
}

@immutable
class ListItem {
  const ListItem(this.blocks, {this.checked});
  final List<ProseBlock> blocks;

  /// A task-list box: null when the item has none.
  final bool? checked;
}

class QuoteBlock extends ProseBlock {
  const QuoteBlock(this.blocks);
  final List<ProseBlock> blocks;
}

class CodeBlock extends ProseBlock {
  const CodeBlock({required this.code, this.language = ''});
  final String code;

  /// The fence's info string, empty when it carried none.
  final String language;
}

enum CellAlign { start, center, end }

class TableBlock extends ProseBlock {
  const TableBlock({required this.header, required this.rows, required this.aligns});
  final List<List<ProseInline>> header;
  final List<List<List<ProseInline>>> rows;
  final List<CellAlign> aligns;
}

class RuleBlock extends ProseBlock {
  const RuleBlock();
}

enum AlertKind { note, tip, important, warning, caution }

/// GitHub's `> [!NOTE]`.
class AlertBlock extends ProseBlock {
  const AlertBlock(this.kind, this.blocks);
  final AlertKind kind;
  final List<ProseBlock> blocks;
}

/// A run of text inside a block.
@immutable
sealed class ProseInline {
  const ProseInline();

  /// The words without markup, for copying and for tests.
  String get plain;
}

class TextRun extends ProseInline {
  const TextRun(this.text);
  final String text;
  @override
  String get plain => text;
}

enum Emphasis { strong, italic, strike }

class StyledRun extends ProseInline {
  const StyledRun(this.emphasis, this.children);
  final Emphasis emphasis;
  final List<ProseInline> children;
  @override
  String get plain => children.map((c) => c.plain).join();
}

class CodeRun extends ProseInline {
  const CodeRun(this.code);
  final String code;
  @override
  String get plain => code;
}

/// A markdown link, an autolink, or a bare path the agent typed.
class LinkRun extends ProseInline {
  const LinkRun(this.url, this.children);
  final String url;
  final List<ProseInline> children;
  @override
  String get plain => children.map((c) => c.plain).join();
}

class BreakRun extends ProseInline {
  const BreakRun();
  @override
  String get plain => '\n';
}

extension ProseInlines on List<ProseInline> {
  String get plain => map((i) => i.plain).join();
}
