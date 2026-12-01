import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/features/agent/prose/prose_cache.dart';
import 'package:lotus_pocket/features/agent/prose/prose_model.dart';

void main() {
  group('settledLength', () {
    test('ends after the last blank line', () {
      expect(settledLength('one\n\ntwo'), 'one\n\n'.length);
    });

    test('a blank line inside an open fence does not count', () {
      const text = 'one\n\n```\na\n\nb';
      expect(settledLength(text), 'one\n\n'.length);
    });

    test('nothing settled before the first blank line', () {
      expect(settledLength('still typing'), 0);
    });
  });

  group('ProseCache', () {
    test('a finished reply is parsed once and then served from memory', () {
      var parses = 0;
      final cache = ProseCache(parse: (t) {
        parses++;
        return [ParagraphBlock([TextRun(t)])];
      });

      final first = cache.blocks('hello');
      final again = cache.blocks('hello');

      expect(parses, 1);
      expect(identical(first, again), isTrue);
    });

    test('while streaming only the unsettled tail is parsed again', () {
      final parsed = <String>[];
      final cache = ProseCache(parse: (t) {
        parsed.add(t);
        return [ParagraphBlock([TextRun(t.trim())])];
      });

      cache.blocks('one\n\ntw', streaming: true);
      cache.blocks('one\n\ntwo', streaming: true);
      final blocks = cache.blocks('one\n\ntwo th', streaming: true);

      expect(parsed, ['one\n\n', 'tw', 'two', 'two th']);
      expect(blocks.map((b) => (b as ParagraphBlock).inlines.plain), ['one', 'two th']);
    });

    test('keeps at most its capacity', () {
      var parses = 0;
      final cache = ProseCache(capacity: 2, parse: (t) {
        parses++;
        return const [];
      });

      cache..blocks('a')..blocks('b')..blocks('c')..blocks('a');

      expect(parses, 4, reason: 'a was evicted by c');
    });
  });
}
