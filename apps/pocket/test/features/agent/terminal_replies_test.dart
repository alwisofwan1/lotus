import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/features/agent/terminal_replies.dart';

void main() {
  test('a cursor position report is the emulator answering, not the operator typing', () {
    expect(isTerminalReply('\x1b[38;2R'), isTrue);
    expect(isTerminalReply('\x1b[0;0R\x1b[32;2R'), isTrue);
  });

  test('device attributes and status answers are replies too', () {
    expect(isTerminalReply('\x1b[?1;2c'), isTrue);
    expect(isTerminalReply('\x1b[>0;276;0c'), isTrue);
    expect(isTerminalReply('\x1b[0n'), isTrue);
  });

  test('keys are not replies', () {
    for (final key in ['a', '\r', '\x1b', '\x03', '\x1b[A', '\x1b[1;5C', '\x1b[3~', 'R', '\x1b[38;2Rx']) {
      expect(isTerminalReply(key), isFalse, reason: key.codeUnits.toString());
    }
  });
}
