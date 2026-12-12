import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/models/ssh_target.dart';

void main() {
  SshTarget readable(String text) => (readSshTarget(text) as SshTargetReadable).target;

  group('readSshTarget', () {
    test('reads user@host with the default port', () {
      final t = readable('dev@100.64.0.10');
      expect((t.user, t.host, t.port), ('dev', '100.64.0.10', 22));
    });

    test('reads an explicit port', () {
      final t = readable(' dev@vps.example.com:2222 ');
      expect((t.user, t.host, t.port), ('dev', 'vps.example.com', 2222));
    });

    test('reads a bracketed IPv6 host', () {
      final t = readable('dev@[fd7a::1]:2200');
      expect((t.host, t.port), ('fd7a::1', 2200));
    });

    test('the store key names host and port, not the user', () {
      expect(readable('a@vps:22').knownHostKey, readable('b@vps').knownHostKey);
      expect(readable('a@vps:2222').knownHostKey, isNot(readable('a@vps').knownHostKey));
    });

    for (final bad in ['', 'vps.example.com', '@vps', 'dev@', 'dev@vps:0', 'dev@vps:70000', 'dev@vps:ssh', 'd v@vps']) {
      test('refuses "$bad" with a reason', () {
        final reading = readSshTarget(bad);
        expect(reading, isA<SshTargetUnreadable>());
        expect((reading as SshTargetUnreadable).reason, isNotEmpty);
      });
    }

    test('prints back the way it was typed', () {
      expect(readable('dev@vps').toString(), 'dev@vps');
      expect(readable('dev@vps:2222').toString(), 'dev@vps:2222');
    });
  });
}
