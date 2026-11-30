import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/features/agent/prompt_send.dart';

void main() {
  group('promptWrites', () {
    test('one line is the text, then Enter as its own write', () {
      expect(promptWrites('fix the tests', bracketed: true), ['fix the tests', '\r']);
    });

    test('a slash command goes as typed, so the TUI sees its own command', () {
      expect(promptWrites('/review', bracketed: true), ['/review', '\r']);
    });

    test('several lines are one bracketed paste when the pane asked for it', () {
      expect(promptWrites('a\nb', bracketed: true), ['\x1b[200~a\nb\x1b[201~', '\r']);
    });

    test('several lines without bracketed paste go as carriage returns', () {
      expect(promptWrites('a\r\nb', bracketed: false), ['a\rb', '\r']);
    });

    test('trailing blank lines are dropped, and blank text sends nothing', () {
      expect(promptWrites('hi\n\n', bracketed: true), ['hi', '\r']);
      expect(promptWrites('  \n ', bracketed: true), isEmpty);
    });
  });

  group('promptRows', () {
    test('the Claude family covers its input rows, others cover none', () {
      expect(promptRows('claude'), 6);
      expect(promptRows('ccs:acme'), 6);
      expect(promptRows('codex'), 0);
      expect(promptRows(null), 0);
    });
  });
}
