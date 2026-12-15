import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/features/agent/chat_transcript.dart';
import 'package:lotus_pocket/models/conversation.dart';

/// `rest-conversation-every-part` holds one part of every type the host can send
/// (`packages/host` builds it from its own typed `Part` union). A type Pocket has not
/// named reads as [UnknownPart]; only the ones below may, on purpose.
const keptAsUnknown = {
  // Answered through the permission card (`/permission`), not drawn from the part.
  'permission',
  // The phone has no mode picker and no usage line yet.
  'mode_change',
  'result',
  // The host's own "I could not name this".
  'unknown',
};

Map<String, Object?> wire() =>
    jsonDecode(File('../../contract/fixtures/rest-conversation-every-part.json').readAsStringSync())
        as Map<String, Object?>;

ConversationPage everyPart() => ConversationPage.fromJson(wire());

void main() {
  test('every part type the host sends is named, or is unknown on purpose', () {
    final turn = (wire()['turns']! as List<Object?>).single! as Map<String, Object?>;
    final notNamed = {
      for (final raw in (turn['parts']! as List<Object?>).cast<Map<String, Object?>>())
        if (Part.fromJson(raw) is UnknownPart) raw['type']! as String,
    };
    expect(notNamed.difference(keptAsUnknown), isEmpty,
        reason: 'a new part type: name it in Part.fromJson, or add it to keptAsUnknown with the reason');
    expect(keptAsUnknown.difference(notNamed), isEmpty,
        reason: 'Pocket names this type now: take it out of keptAsUnknown');
  });

  test('a waiting gate says the desktop answers it, with the command', () {
    final gate = everyPart().turns.single.parts.whereType<GatePart>().single;
    expect(gate.isOpen, isTrue);
    expect(gate.target, 'git push origin main');

    final items = ChatTranscript.ofTurns([everyPart().turns.single]).items;
    final line = items.singleWhere((i) => i.label == 'gate');
    expect(line.kind, ChatLine.notice);
    expect(line.text, 'Waiting for approval on the desktop: Push to a remote — git push origin main');
  });

  test('a settled gate says how the desktop answered', () {
    GatePart settled(String outcome) => Part.fromJson({
          'id': 'g', 'ts': 0, 'seq': 0, 'provenance': 'native', 'type': 'gate',
          'requestId': 'r', 'title': 'Push to a remote', 'target': 'git push', 'outcome': outcome,
        }) as GatePart;
    Turn turn(Part p) => Turn(turnId: 't', startedAt: DateTime(2026), parts: [p]);
    String words(String outcome) =>
        ChatTranscript.ofTurns([turn(settled(outcome))]).items.single.text;

    expect(words('approved'), 'Approved on the desktop: Push to a remote — git push');
    expect(words('rejected'), 'Rejected on the desktop: Push to a remote — git push');
  });
}
