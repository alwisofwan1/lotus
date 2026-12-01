import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/agent/chat_transcript.dart';
import 'package:lotus_pocket/features/agent/widgets/chat_lines.dart';
import 'package:lotus_pocket/features/agent/widgets/reply_actions.dart';

ChatItem reply(String text) => ChatItem(kind: ChatLine.prose, text: text, timestamp: DateTime(2026, 9, 16, 14, 7));

Future<void> show(WidgetTester tester, Widget child) async {
  await tester.pumpWidget(MaterialApp(
    theme: buildAppTheme(),
    home: Scaffold(body: Padding(padding: const EdgeInsets.all(18), child: SingleChildScrollView(child: child))),
  ));
  await tester.pump();
}

final copyIcon = find.byKey(const ValueKey('reply-copy'));
final quoteIcon = find.byKey(const ValueKey('reply-quote'));

void main() {
  testWidgets('the answer keeps Copy and Quote in view', (tester) async {
    await show(tester, ProseLine(item: reply('Sudah kuperbaiki.'), onQuote: (_) {}));
    expect(copyIcon, findsOneWidget);
    expect(quoteIcon, findsOneWidget);
  });

  testWidgets('an earlier reply shows them on a tap and hides them on the next', (tester) async {
    await show(tester, ProseLine(item: reply('Kondisi main bersih.'), onQuote: (_) {}, answer: false));
    expect(copyIcon, findsNothing);

    await tester.tap(find.textContaining('Kondisi main', findRichText: true).first);
    await tester.pumpAndSettle();
    expect(copyIcon, findsOneWidget, reason: 'the tap reaches past the selection region');

    await tester.tap(find.textContaining('Kondisi main', findRichText: true).first);
    await tester.pumpAndSettle();
    expect(copyIcon, findsNothing);
  });

  testWidgets('Copy copies the whole reply and says so', (tester) async {
    final copied = <String>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') copied.add((call.arguments as Map)['text'] as String);
      return null;
    });
    addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));

    await show(tester, const ReplyActions(text: 'Ganti ke H.264.\n'));
    await tester.tap(copyIcon);
    await tester.pump();
    expect(copied, ['Ganti ke H.264.']);
    expect(find.text('Copied'), findsOneWidget);
    expect(find.byKey(const ValueKey('reply-check')), findsOneWidget);

    await tester.pump(const Duration(milliseconds: 1500));
    expect(find.text('Copied'), findsNothing);
    expect(copyIcon, findsOneWidget);
  });

  testWidgets('Quote hands the reply to the composer', (tester) async {
    String? quoted;
    await show(tester, ReplyActions(text: 'ganti Codec ke H.264', onQuote: (t) => quoted = t));
    await tester.tap(quoteIcon);
    expect(quoted, 'ganti Codec ke H.264');
  });

  testWidgets('no Quote where there is no composer', (tester) async {
    await show(tester, const ReplyActions(text: 'x'));
    expect(quoteIcon, findsNothing);
    expect(copyIcon, findsOneWidget);
  });

  testWidgets('each icon is a full 44-wide target', (tester) async {
    await show(tester, ReplyActions(text: 'x', onQuote: (_) {}));
    for (final icon in [copyIcon, quoteIcon]) {
      expect(tester.getSize(find.ancestor(of: icon, matching: find.byType(InkResponse))).width, 44);
    }
  });
}
