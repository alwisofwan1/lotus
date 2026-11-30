import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/features/agent/mouse_wheel.dart';

void main() {
  test("xterm.dart's shifted wheel codes become plain wheel up/down", () {
    expect(fixWheel('\x1b[<68;54;31M'), '\x1b[<64;54;31M');
    expect(fixWheel('\x1b[<69;49;44M\x1b[<69;49;45M'), '\x1b[<65;49;44M\x1b[<65;49;45M');
    expect(fixWheel('\x1b[Md!!'), '\x1b[M`!!');
  });

  test('anything that is not a wheel report passes unchanged', () {
    expect(fixWheel('ls -la\r'), 'ls -la\r');
    expect(fixWheel('\x1b[A'), '\x1b[A');
    expect(fixWheel('\x1b[<0;3;4M'), '\x1b[<0;3;4M');
  });

  test('only a pure run of wheel reports counts as a scroll', () {
    expect(isWheelOnly('\x1b[<64;1;1M\x1b[<65;1;2M'), isTrue);
    expect(isWheelOnly('\x1b[M`!!'), isTrue);
    expect(isWheelOnly('\x1b[<0;1;1M'), isFalse, reason: 'a click is not a scroll');
    expect(isWheelOnly('\x1b[<64;1;1Mx'), isFalse, reason: 'typing rides along');
    expect(isWheelOnly('\x1b[A'), isFalse);
    expect(isWheelOnly(''), isFalse);
  });
}
