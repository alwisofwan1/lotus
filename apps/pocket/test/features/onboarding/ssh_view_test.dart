import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/data/pairing_outcome.dart';
import 'package:lotus_pocket/data/ssh_pairing_outcome.dart';
import 'package:lotus_pocket/features/onboarding/ssh/ssh_view.dart';
import 'package:lotus_pocket/models/ssh_target.dart';

const _vps = SshTarget(user: 'dev', host: '100.64.0.10');

void main() {
  SshFailureView view(SshPairingOutcome o) => failureViewOf(o, _vps)!;

  test('a declined host key is not a failure', () {
    expect(failureViewOf(const SshHostKeyDeclined(), _vps), isNull);
  });

  test('a refused key gives the exact line to append, pinned to lotus-pair', () {
    final v = view(const SshKeyNotAccepted('restrict,command="lotus-pair --json" ssh-ed25519 AAAA lotus-pocket'));

    expect(v.command, "echo 'restrict,command=\"lotus-pair --json\" ssh-ed25519 AAAA lotus-pocket' >> ~/.ssh/authorized_keys");
    expect(v.route.toServer, RouteMark.bad);
  });

  test('a refused key offers the password first; a refused password says so', () {
    expect(view(const SshKeyNotAccepted('k')).next, SshNextMove.password);
    expect(view(const SshKeyNotAccepted('k')).passwordRefused, isFalse);
    final refused = view(const SshPasswordRefused('k'));
    expect((refused.next, refused.passwordRefused), (SshNextMove.password, true));
    expect(refused.command, contains("'k'"));
  });

  test('a changed key offers only forgetting it, and shows both keys', () {
    const a = SshHostKey(type: 'ssh-ed25519', fingerprint: 'SHA256:a');
    const b = SshHostKey(type: 'ssh-ed25519', fingerprint: 'SHA256:b');

    final v = view(const SshHostKeyChanged(expected: a, presented: b));

    expect(v.next, SshNextMove.forgetKey);
    expect((v.trusted, v.presented), (a, b));
    expect(v.route.server, RouteMark.bad);
  });

  test('a timeout names Tailscale and the host', () {
    final v = view(const SshUnreachable(SshCause.timedOut, 'x'));
    expect(v.body, contains('Tailscale'));
    expect(v.body, contains('100.64.0.10'));
  });

  test('every pair.sh slug becomes an instruction with a command', () {
    for (final slug in ['host_not_running', 'facade_unbound', 'loopback_bind', 'secret_refused', 'no_admin_secret']) {
      final v = view(SshHostNotReady(slug, 'm'));
      expect(v.command, isNotNull, reason: slug);
      expect(v.details, startsWith(slug));
      expect(v.route.toLotus, RouteMark.bad);
    }
  });

  test('a missing lotus-pair command points at the installer', () {
    final v = view(const SshHostNotReady('unreadable_reply', 'exit 127: bash: lotus-pair: command not found'));
    expect(v.title, contains('lotus-pair'));
    expect(v.command, contains('install.sh'));
  });

  test('a refused pairing code reuses the pairing diagnosis', () {
    final v = view(const SshPairingFinished(PairingCodeRefused()));
    expect(v.title, 'That code did not work.');
  });

  test('the route moves forward with each step', () {
    expect(RouteState.during(SshStep.loggingIn).toServer, RouteMark.go);
    expect(RouteState.during(SshStep.gettingCode).toLotus, RouteMark.go);
    expect(RouteState.during(SshStep.pairing).lotus, RouteMark.go);
  });

  test('no copy on these screens uses an em dash', () {
    final outcomes = <SshPairingOutcome>[
      const SshKeyNotAccepted('k'),
      const SshUnreachable(SshCause.refused, 'r'),
      const SshHostNotReady('host_not_running', 'm'),
      const SshHostNotReady('other', 'm'),
    ];
    for (final o in outcomes) {
      final v = view(o);
      expect('${v.title}${v.body}', isNot(contains('—')));
    }
  });
}
