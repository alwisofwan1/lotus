import 'dart:convert';

import 'package:dartssh2/dartssh2.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/core/dartssh_runner.dart';

void main() {
  test('a made key reads back as the same OpenSSH ed25519 key', () {
    final made = const Ed25519KeyMaker().generate('lotus-pocket');

    final parsed = SSHKeyPair.fromPem(made.privatePem).single;
    final blob = base64.encode(parsed.toPublicKey().encode());

    expect(made.privatePem, startsWith('-----BEGIN OPENSSH PRIVATE KEY-----'));
    expect(made.publicLine, 'ssh-ed25519 $blob lotus-pocket');
  });

  test('two keys are never the same', () {
    const maker = Ed25519KeyMaker();
    expect(maker.generate('a').publicLine, isNot(maker.generate('a').publicLine));
  });
}
