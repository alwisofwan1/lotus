import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/features/agent/prose/prose_model.dart';
import 'package:lotus_pocket/features/agent/prose/prose_parser.dart';

T only<T>(List<ProseBlock> blocks) => blocks.single as T;

void main() {
  group('inline', () {
    test('strong, italic, strike, code and a link keep their words', () {
      final p = only<ParagraphBlock>(parseProse('A **bold** _it_ ~~gone~~ `x()` [doc](https://acme.dev).'));

      expect(p.inlines.plain, 'A bold it gone x() doc.');
      expect(p.inlines.whereType<StyledRun>().map((r) => r.emphasis),
          [Emphasis.strong, Emphasis.italic, Emphasis.strike]);
      expect(p.inlines.whereType<CodeRun>().single.code, 'x()');
      expect(p.inlines.whereType<LinkRun>().single.url, 'https://acme.dev');
    });

    test('a bare URL and a bare path become links; plain words with a slash do not', () {
      final p = only<ParagraphBlock>(parseProse('See https://acme.dev/a, lib/main.dart and dan/atau.'));

      expect(p.inlines.whereType<LinkRun>().map((l) => l.url), ['https://acme.dev/a', 'lib/main.dart']);
      expect(p.inlines.plain, 'See https://acme.dev/a, lib/main.dart and dan/atau.');
    });

    test('a path inside backticks stays code', () {
      final p = only<ParagraphBlock>(parseProse('Open `lib/main.dart` now'));
      expect(p.inlines.whereType<LinkRun>(), isEmpty);
    });

    test('[2] in a sentence stays a bracketed digit', () {
      expect(only<ParagraphBlock>(parseProse('pilih opsi [2] saja')).inlines.plain, 'pilih opsi [2] saja');
    });

    test('raw HTML and ampersands are shown as written', () {
      expect(only<ParagraphBlock>(parseProse('a <b>x</b> & b')).inlines.plain, 'a <b>x</b> & b');
    });
  });

  group('blocks', () {
    test('headings keep their level', () {
      final blocks = parseProse('# One\n\n### Three');
      expect(blocks.cast<HeadingBlock>().map((h) => h.level), [1, 3]);
    });

    test('an ordered list keeps its start, a task list its boxes', () {
      final ordered = only<ListBlock>(parseProse('3. c\n4. d'));
      expect((ordered.ordered, ordered.start, ordered.items.length), (true, 3, 2));

      final tasks = only<ListBlock>(parseProse('- [x] done\n- [ ] open'));
      expect(tasks.items.map((i) => i.checked), [true, false]);
      expect((tasks.items.first.blocks.single as ParagraphBlock).inlines.plain, 'done');
    });

    test('a nested list sits inside its item', () {
      final list = only<ListBlock>(parseProse('- a\n  - b'));
      expect(list.items.single.blocks.whereType<ListBlock>().single.items.length, 1);
    });

    test('a fenced block keeps its language and its exact text', () {
      final code = only<CodeBlock>(parseProse('```dart\nfinal a = 1;\n  b();\n```'));
      expect((code.language, code.code), ('dart', 'final a = 1;\n  b();'));
    });

    test('a table keeps header, rows and alignment', () {
      final table = only<TableBlock>(parseProse('| Name | Runs |\n|:--|--:|\n| a | 12 |\n| b | 8 |'));

      expect(table.header.map((c) => c.plain), ['Name', 'Runs']);
      expect(table.rows.map((r) => r.map((c) => c.plain).toList()), [['a', '12'], ['b', '8']]);
      expect(table.aligns, [CellAlign.start, CellAlign.end]);
    });

    test('quote, rule and alert', () {
      final blocks = parseProse('> said\n\n---\n\n> [!WARNING]\n> careful');

      expect((blocks[0] as QuoteBlock).blocks.single, isA<ParagraphBlock>());
      expect(blocks[1], isA<RuleBlock>());
      final alert = blocks[2] as AlertBlock;
      expect(alert.kind, AlertKind.warning);
      expect((alert.blocks.single as ParagraphBlock).inlines.plain, 'careful');
    });

    test('empty text is no blocks', () {
      expect(parseProse('  \n'), isEmpty);
    });
  });
}
