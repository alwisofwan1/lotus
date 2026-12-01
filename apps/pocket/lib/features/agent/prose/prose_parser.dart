import 'package:markdown/markdown.dart' as md;

import 'prose_model.dart';

/// GitHub-flavoured markdown minus inline HTML: an agent's `<b>` is shown as written.
final md.ExtensionSet _syntax = md.ExtensionSet(
  const [
    md.FencedCodeBlockSyntax(),
    md.TableSyntax(),
    md.UnorderedListWithCheckboxSyntax(),
    md.OrderedListWithCheckboxSyntax(),
    md.AlertBlockSyntax(),
  ],
  [md.StrikethroughSyntax(), md.AutolinkExtensionSyntax()],
);

/// [text] as blocks. Pure, so a caller may cache the answer by text.
List<ProseBlock> parseProse(String text) {
  if (text.trim().isEmpty) return const [];
  final doc = md.Document(extensionSet: _syntax, encodeHtml: false);
  return _blocks(doc.parse(text));
}

List<ProseBlock> _blocks(List<md.Node> nodes) => [
      for (final node in nodes)
        ?_block(node),
    ];

ProseBlock? _block(md.Node node) {
  if (node is md.Text) {
    final text = node.text.trim();
    return text.isEmpty ? null : ParagraphBlock(_linked(text));
  }
  if (node is! md.Element) return null;
  final children = node.children ?? const <md.Node>[];
  return switch (node.tag) {
    'p' => ParagraphBlock(_inlines(children)),
    'h1' || 'h2' || 'h3' || 'h4' || 'h5' || 'h6' => HeadingBlock(int.parse(node.tag.substring(1)), _inlines(children)),
    'ul' || 'ol' => _list(node),
    'blockquote' => QuoteBlock(_blocks(children)),
    'pre' => _code(node),
    'table' => _table(node),
    'hr' => const RuleBlock(),
    'div' when (node.attributes['class'] ?? '').contains('markdown-alert') => _alert(node),
    _ => ParagraphBlock(_inlines(children)),
  };
}

ListBlock _list(md.Element node) => ListBlock(
      ordered: node.tag == 'ol',
      start: int.tryParse(node.attributes['start'] ?? '') ?? 1,
      items: [
        for (final li in (node.children ?? const <md.Node>[]).whereType<md.Element>())
          _item(li),
      ],
    );

/// A tight item's text arrives bare, a loose item's in `<p>`; both become paragraphs.
ListItem _item(md.Element li) {
  bool? checked;
  final blocks = <ProseBlock>[];
  final loose = <md.Node>[];
  void flush() {
    if (loose.isEmpty) return;
    final inlines = _inlines(loose);
    if (inlines.plain.trim().isNotEmpty) blocks.add(ParagraphBlock(inlines));
    loose.clear();
  }

  for (final child in li.children ?? const <md.Node>[]) {
    if (child is md.Element && child.tag == 'input') {
      checked = child.attributes['checked'] == 'true';
    } else if (child is md.Element && _blockTags.contains(child.tag)) {
      flush();
      if (_block(child) case final block?) blocks.add(block);
    } else {
      loose.add(child);
    }
  }
  flush();
  return ListItem(blocks, checked: checked);
}

const _blockTags = {'p', 'ul', 'ol', 'pre', 'blockquote', 'table', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div'};

CodeBlock _code(md.Element pre) {
  final code = pre.children?.whereType<md.Element>().firstOrNull;
  final language = (code?.attributes['class'] ?? '').replaceFirst('language-', '');
  final text = (code ?? pre).textContent;
  return CodeBlock(code: text.endsWith('\n') ? text.substring(0, text.length - 1) : text, language: language);
}

TableBlock _table(md.Element table) {
  final rows = <md.Element>[
    for (final section in (table.children ?? const <md.Node>[]).whereType<md.Element>())
      ...(section.children ?? const <md.Node>[]).whereType<md.Element>(),
  ];
  List<md.Element> cells(md.Element row) => (row.children ?? const <md.Node>[]).whereType<md.Element>().toList();
  final head = rows.isEmpty ? <md.Element>[] : cells(rows.first);
  return TableBlock(
    header: [for (final c in head) _inlines(c.children ?? const [])],
    rows: [
      for (final row in rows.skip(1)) [for (final c in cells(row)) _inlines(c.children ?? const [])],
    ],
    aligns: [for (final c in head) _align(c.attributes['align'])],
  );
}

CellAlign _align(String? value) => switch (value) {
      'center' => CellAlign.center,
      'right' => CellAlign.end,
      _ => CellAlign.start,
    };

AlertBlock _alert(md.Element div) {
  final kind = AlertKind.values.firstWhere(
    (k) => (div.attributes['class'] ?? '').contains('markdown-alert-${k.name}'),
    orElse: () => AlertKind.note,
  );
  final body = (div.children ?? const <md.Node>[])
      .where((n) => !(n is md.Element && n.attributes['class'] == 'markdown-alert-title'))
      .toList();
  return AlertBlock(kind, _blocks(body));
}

List<ProseInline> _inlines(List<md.Node> nodes) => [for (final n in nodes) ..._inline(n)];

List<ProseInline> _inline(md.Node node) {
  if (node is md.Text) return _linked(node.text);
  if (node is! md.Element) return const [];
  final children = node.children ?? const <md.Node>[];
  return switch (node.tag) {
    'strong' => [StyledRun(Emphasis.strong, _inlines(children))],
    'em' => [StyledRun(Emphasis.italic, _inlines(children))],
    'del' => [StyledRun(Emphasis.strike, _inlines(children))],
    'code' => [CodeRun(node.textContent)],
    'a' => [LinkRun(node.attributes['href'] ?? node.textContent, _inlines(children))],
    'br' => const [BreakRun()],
    'img' => [LinkRun(node.attributes['src'] ?? '', [TextRun(node.attributes['alt'] ?? 'image')])],
    _ => _inlines(children),
  };
}

/// Paths the agent typed (`lib/main.dart`): a separator **and** an extension, so `dan/atau` stays text.
final RegExp _bare = RegExp(r'(?<![\w/])[\w.\-~]*(?:/[\w.\-~]+)+\.\w{1,8}(?::\d+)?');

List<ProseInline> _linked(String text) {
  final out = <ProseInline>[];
  var at = 0;
  for (final m in _bare.allMatches(text)) {
    if (m.start > at) out.add(TextRun(text.substring(at, m.start)));
    out.add(LinkRun(m[0]!, [TextRun(m[0]!)]));
    at = m.end;
  }
  if (at < text.length) out.add(TextRun(text.substring(at)));
  return out;
}
