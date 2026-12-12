import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:dartssh2/dartssh2.dart';
import 'package:pinenacl/ed25519.dart' as ed25519;

import '../models/ssh_target.dart';
import 'socket_cause.dart';
import 'ssh.dart';
import 'transport.dart';

class DartSshRunner implements SshRunner {
  const DartSshRunner({this.timeout = const Duration(seconds: 20)});

  final Duration timeout;

  @override
  Future<SshRun> run({
    required SshTarget target,
    required String privateKeyPem,
    required FutureOr<bool> Function(SshHostKey key) checkHostKey,
    required String command,
    String? stdin,
    void Function()? onLoggedIn,
    String? password,
  }) async {
    final SSHSocket socket;
    try {
      socket = await SSHSocket.connect(target.host, target.port, timeout: timeout);
    } on SocketException catch (e) {
      throw SshUnavailable(_networkCause(e), '$e');
    }
    var keyRejected = false;
    // Offered once: a second ask means it was wrong, and null ends the attempt instead of looping.
    var offered = false;
    String? once() {
      if (password == null || offered) return null;
      offered = true;
      return password;
    }

    final client = SSHClient(
      socket,
      username: target.user,
      identities: password == null ? SSHKeyPair.fromPem(privateKeyPem) : null,
      onPasswordRequest: password == null ? null : once,
      onUserInfoRequest: password == null
          ? null
          : (request) {
              final answer = once();
              return answer == null ? null : [for (final p in request.prompts) p.echo ? '' : answer];
            },
      onVerifyHostKey: (type, fingerprint) async {
        final trusted = await checkHostKey(SshHostKey(type: type, fingerprint: utf8.decode(fingerprint)));
        keyRejected = !trusted;
        return trusted;
      },
    );
    try {
      await client.authenticated.timeout(timeout);
      onLoggedIn?.call();
      final session = await client.execute(command);
      final out = session.stdout.cast<List<int>>().transform(utf8.decoder).join();
      final err = session.stderr.cast<List<int>>().transform(utf8.decoder).join();
      if (stdin != null) session.stdin.add(Uint8List.fromList(utf8.encode(stdin)));
      await session.stdin.close();
      await session.done.timeout(timeout);
      return SshRun(exitCode: session.exitCode ?? -1, stdout: await out, stderr: await err);
    } on TimeoutException {
      throw const SshUnavailable(SshCause.timedOut, 'No answer in time.');
    } on SSHAuthError catch (e) {
      throw SshUnavailable(SshCause.authRefused, '$e');
    } on SSHError catch (e) {
      // A refused host key surfaces as whatever error the aborted handshake raised.
      throw SshUnavailable(keyRejected ? SshCause.hostKeyRejected : SshCause.unknown, '$e');
    } finally {
      client.close();
    }
  }

  static SshCause _networkCause(SocketException e) => switch (causeOf(e)) {
        TransportCause.refused => SshCause.refused,
        TransportCause.timedOut => SshCause.timedOut,
        TransportCause.unroutable => SshCause.unroutable,
        _ => SshCause.unknown,
      };
}

class Ed25519KeyMaker implements SshKeyMaker {
  const Ed25519KeyMaker();

  @override
  SshKeyMaterial generate(String comment) {
    final signing = ed25519.SigningKey.generate();
    final pair = OpenSSHEd25519KeyPair(
      Uint8List.fromList(signing.verifyKey.asTypedList),
      Uint8List.fromList(signing.asTypedList),
      comment,
    );
    final publicBlob = base64.encode(pair.toPublicKey().encode());
    return SshKeyMaterial(privatePem: pair.toPem(), publicLine: 'ssh-ed25519 $publicBlob $comment');
  }
}
