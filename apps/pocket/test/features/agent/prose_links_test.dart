import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/agent/chat_transcript.dart';
import 'package:lotus_pocket/features/agent/link_target.dart';
import 'package:lotus_pocket/features/agent/widgets/chat_lines.dart';

ChatItem reply(String text) => ChatItem(
      kind: ChatLine.prose,
      text: text,
      timestamp: DateTime(2026, 9, 17, 9, 30),
    );

Future<void> show(WidgetTester tester, String text) async {
  await tester.pumpWidget(
    MaterialApp(
      theme: buildAppTheme(),
      home: Scaffold(
        body: SingleChildScrollView(
          child: ProseLine(item: reply(text), agent: 'nita', onQuote: (_) {}),
        ),
      ),
    ),
  );
  await tester.pump();
}

/// Every run a tap opens, as the operator reads it. Links are spans inside the sentence,
/// so this groups neighbouring text that shares one recognizer.
List<String> links(WidgetTester tester) {
  final found = <String>[];
  for (final paragraph in tester.renderObjectList<RenderParagraph>(find.byType(RichText))) {
    GestureRecognizer? open;
    paragraph.text.visitChildren((span) {
      final tap = span is TextSpan ? span.recognizer : null;
      final text = span is TextSpan ? span.text ?? '' : '';
      if (tap != null && identical(tap, open)) {
        found.last += text;
      } else if (tap != null) {
        found.add(text);
      }
      open = tap;
      return true;
    });
  }
  return found;
}

/// Taps the middle of [words] where they sit inside their paragraph.
Future<void> tapLink(WidgetTester tester, String words) async {
  final paragraph = tester
      .renderObjectList<RenderParagraph>(find.byType(RichText))
      .firstWhere((p) => p.text.toPlainText().contains(words));
  final start = paragraph.text.toPlainText().indexOf(words);
  final boxes = paragraph.getBoxesForSelection(
    TextSelection(baseOffset: start, extentOffset: start + words.length),
  );
  await tester.tapAt(paragraph.localToGlobal(boxes.first.toRect().center));
}

void main() {
  group('whose machine a link is on', () {
    test('a public address is reachable from the phone', () {
      final target = LinkTarget.of('https://pub.dev/packages/record');

      expect(target.kind, LinkKind.web);
      expect(target.reachableFromPhone, isTrue);
    });

    test('loopback belongs to the agent, whatever port it names', () {
      for (final raw in [
        'http://127.0.0.1:9877/admin',
        'http://localhost:3000',
        'http://0.0.0.0:8080/',
      ]) {
        expect(LinkTarget.of(raw).kind, LinkKind.machine, reason: raw);
        expect(LinkTarget.of(raw).reachableFromPhone, isFalse, reason: raw);
      }
    });

    test('a private address is the agent\'s network, not the phone\'s', () {
      for (final raw in [
        'http://192.168.1.4:3000',
        'http://10.0.0.7/status',
        'http://172.20.0.2:5173',
        'http://obscam.local:9877',
      ]) {
        expect(LinkTarget.of(raw).kind, LinkKind.machine, reason: raw);
      }
    });

    test('a public address that merely looks private is not', () {
      // 172.32 is outside the private block, and the classification has to know that or
      // it will refuse to open perfectly reachable addresses.
      expect(LinkTarget.of('http://172.32.0.1/').kind, LinkKind.web);
      expect(LinkTarget.of('https://192.169.1.1/').kind, LinkKind.web);
    });

    test('a path keeps the line the agent pointed at', () {
      final target = LinkTarget.of('apps/pocket/lib/main.dart:88');

      expect(target.kind, LinkKind.path);
      expect(target.line, 88);
      expect(target.raw, 'apps/pocket/lib/main.dart:88');
    });
  });

  group('a link the agent simply typed', () {
    testWidgets('opens a sheet that names what it points at', (tester) async {
      await show(tester, 'Panelnya ada di http://127.0.0.1:9877/admin sekarang.');

      await tapLink(tester, 'http://127.0.0.1:9877/admin');
      await tester.pumpAndSettle();

      expect(find.text('alamat di mesin agen — bukan di ponsel ini'), findsOneWidget);
      // No browser row: the address is on the other machine, and an action that cannot
      // work is worse than one that is absent.
      expect(find.text('BUKA'), findsNothing);
      expect(find.text('SALIN'), findsOneWidget);
      expect(find.text('ADD TO CHAT'), findsWidgets);
    });

    testWidgets('offers to open one the phone can actually reach', (tester) async {
      await show(tester, 'lihat https://pub.dev/packages/record untuk detailnya');

      await tapLink(tester, 'https://pub.dev/packages/record');
      await tester.pumpAndSettle();

      expect(find.text('BUKA'), findsOneWidget);
      expect(find.text('terbuka di ponsel ini'), findsOneWidget);
    });

    testWidgets('stops before the punctuation that ends the sentence', (tester) async {
      await show(tester, 'ada di https://pub.dev/packages/record.');

      expect(links(tester), ['https://pub.dev/packages/record']);
    });

    testWidgets('a path with a line number is pressable too', (tester) async {
      await show(tester, 'baris yang kuubah: lib/features/agent/main.dart:88');

      await tapLink(tester, 'lib/features/agent/main.dart:88');
      await tester.pumpAndSettle();

      expect(find.text('berkas di mesin agen'), findsOneWidget);
    });

    testWidgets('ordinary prose with a slash in it is left alone', (tester) async {
      await show(tester, 'pilih h264 dan/atau vp9, dua/tiga percobaan lagi');

      // No separator-plus-extension, so nothing here is a path: this is the case that
      // makes the pattern strict rather than generous.
      expect(links(tester), isEmpty);
    });

    testWidgets('a link longer than the phone wraps rather than overflowing',
        (tester) async {
      // Seen on the emulator: a path ran to the right edge of a 1080px screen. A
      // `WidgetSpan` that refuses to wrap would push past it, and the paragraph would
      // overflow silently in release and paint a yellow band in debug.
      tester.view.physicalSize = const Size(390 * 3, 844 * 3);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);

      await show(
        tester,
        'berkasnya di /Users/alwisofwan/workspace/experiments/Lotus/apps/pocket/'
        'lib/features/agent/widgets/agent_prose.dart:188 ya',
      );

      expect(tester.takeException(), isNull);
    });

    testWidgets('a URL inside backticks stays code', (tester) async {
      await show(tester, 'jalankan `curl http://127.0.0.1:9877/health` dulu');

      // Code is parsed before links, so the address inside it is never made pressable.
      expect(links(tester), isEmpty);
      expect(find.textContaining('curl http://127.0.0.1:9877/health'), findsOneWidget);
    });
  });
}
