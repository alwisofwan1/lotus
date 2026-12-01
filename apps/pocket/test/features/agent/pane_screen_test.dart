import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/features/agent/pane_screen.dart';
import 'package:xterm/xterm.dart';

Terminal _screen(List<String> rows) {
  final t = Terminal(maxLines: 400)..resize(40, 12);
  t.write(rows.join('\r\n'));
  return t;
}

final _rule = '─' * 40;

void main() {
  test('reads text typed in the input row between the rules', () {
    final s = PaneScreen(_screen(['hello', _rule, '❯ git sta', _rule, '  status']));
    expect(s.typed, 'git sta');
    expect(s.inputRow, isNotNull);
  });

  test('a faint placeholder is not typed text', () {
    final s = PaneScreen(_screen([_rule, '❯ \x1b[2mTry "fix lint"\x1b[0m', _rule]));
    expect(s.typed, isNull);
  });

  test('no input box, nothing typed', () {
    expect(PaneScreen(_screen([r'$ ls', 'a b c'])).typed, isNull);
  });

  test('a queued echo above the spinner is not the input row', () {
    final s = PaneScreen(_screen([
      'the story so far',
      '',
      '\x1b[48;5;237m❯ q one\x1b[0m',
      '',
      '\x1b[48;5;237m❯ also say hi\x1b[0m',
      '  ⎿  Queued · ctrl+x ctrl+s to send now',
      '✻ Working…',
      _rule,
      '❯ ',
      _rule,
    ]));
    expect(s.typed, isNull);
    expect(s.queued, 2);
    expect(s.echoes('also say hi'), 1);
  });

  test('nothing held, nothing queued', () {
    expect(PaneScreen(_screen(['\x1b[48;5;237m❯ hi\x1b[0m', 'hello'])).queued, 0);
  });

  test('the input row itself does not count as an echo', () {
    final s = PaneScreen(_screen([_rule, '❯ fix the build', _rule]));
    expect(s.echoes('fix the build'), 0);
  });

  test('the echo key is the first words, spaced as the pane spaces them', () {
    expect(PaneScreen.echoKey('  fix   the build\nand more'), 'fix the build');
    expect(PaneScreen.echoKey('a' * 30).length, 20);
  });
}
