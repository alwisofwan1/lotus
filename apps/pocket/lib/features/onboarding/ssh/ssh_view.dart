import '../../../data/pairing_outcome.dart';
import '../../../data/ssh_pairing_outcome.dart';
import '../../../models/ssh_target.dart';
import '../pairing_diagnosis.dart';

/// One mark on the phone → server → Lotus route.
enum RouteMark { idle, ok, go, bad }

/// The route drawn at the top of every SSH screen: where the connection got to, and where it stopped.
class RouteState {
  const RouteState(this.phone, this.toServer, this.server, this.toLotus, this.lotus);

  final RouteMark phone;
  final RouteMark toServer;
  final RouteMark server;
  final RouteMark toLotus;
  final RouteMark lotus;

  static const RouteState waiting =
      RouteState(RouteMark.idle, RouteMark.idle, RouteMark.idle, RouteMark.idle, RouteMark.idle);
  static const RouteState paired = RouteState(RouteMark.ok, RouteMark.ok, RouteMark.ok, RouteMark.ok, RouteMark.ok);

  static RouteState during(SshStep step) => switch (step) {
        SshStep.addingKey || SshStep.loggingIn =>
          const RouteState(RouteMark.ok, RouteMark.go, RouteMark.idle, RouteMark.idle, RouteMark.idle),
        SshStep.gettingCode =>
          const RouteState(RouteMark.ok, RouteMark.ok, RouteMark.ok, RouteMark.go, RouteMark.idle),
        SshStep.pairing => const RouteState(RouteMark.ok, RouteMark.ok, RouteMark.ok, RouteMark.ok, RouteMark.go),
      };

  static const RouteState serverUnreached =
      RouteState(RouteMark.idle, RouteMark.bad, RouteMark.idle, RouteMark.idle, RouteMark.idle);
  static const RouteState serverChanged =
      RouteState(RouteMark.idle, RouteMark.idle, RouteMark.bad, RouteMark.idle, RouteMark.idle);
  static const RouteState lotusUnreached =
      RouteState(RouteMark.ok, RouteMark.ok, RouteMark.ok, RouteMark.bad, RouteMark.bad);
}

enum SshNextMove { tryAgain, forgetKey, password }

/// A stopped connect, worded as what to do next.
class SshFailureView {
  const SshFailureView({
    required this.title,
    required this.body,
    required this.route,
    this.command,
    this.commandNote,
    this.details,
    this.next = SshNextMove.tryAgain,
    this.trusted,
    this.presented,
    this.passwordRefused = false,
  });

  final String title;
  final String body;
  final RouteState route;

  /// The one thing to run on the server, with a Copy beside it.
  final String? command;
  final String? commandNote;

  /// The raw slug and message, folded under Details.
  final String? details;
  final SshNextMove next;
  final SshHostKey? trusted;
  final SshHostKey? presented;

  /// The last password did not open the server (or it takes keys only).
  final bool passwordRefused;
}

const String _reinstall = 'bash packages/host/deploy/install.sh';

/// Null for a success and for a declined host key: neither is a failure to explain.
SshFailureView? failureViewOf(SshPairingOutcome outcome, SshTarget target) => switch (outcome) {
      SshPairingFinished(:final pairing) => _pairingView(pairing),
      SshHostKeyDeclined() => null,
      SshKeyNotAccepted(:final authorizedKeysLine) => _addKeyView(authorizedKeysLine, refused: false),
      SshPasswordRefused(:final authorizedKeysLine) => _addKeyView(authorizedKeysLine, refused: true),
      SshHostKeyChanged(:final expected, :final presented) => SshFailureView(
          title: "This server's key changed",
          body: 'Pocket stopped before logging in. A reinstall does this. So does someone in the middle.',
          route: RouteState.serverChanged,
          next: SshNextMove.forgetKey,
          trusted: expected,
          presented: presented,
        ),
      SshUnreachable(:final cause, :final reason) => SshFailureView(
          title: "Can't reach the server",
          body: _unreachableBody(cause, target),
          route: RouteState.serverUnreached,
          details: '${cause.name}\n$reason',
        ),
      SshHostNotReady(:final slug, :final message) => _hostView(slug, message),
    };

/// The key is unknown to the server: offer the password once, with the manual line behind a row.
SshFailureView _addKeyView(String line, {required bool refused}) => SshFailureView(
      title: "Add this phone's key",
      body: 'The server does not know this phone yet. Pocket can add its key for you.',
      route: RouteState.serverUnreached,
      command: "echo '$line' >> ~/.ssh/authorized_keys",
      commandNote: 'Pairing only, no shell',
      next: SshNextMove.password,
      passwordRefused: refused,
    );

SshFailureView? _pairingView(PairingOutcome pairing) {
  final diagnosis = PairingDiagnosis.of(pairing);
  if (diagnosis == null) return null;
  return SshFailureView(
    title: diagnosis.title,
    body: diagnosis.detail,
    route: RouteState.lotusUnreached,
  );
}

String _unreachableBody(SshCause cause, SshTarget target) => switch (cause) {
      SshCause.timedOut => 'No answer from ${target.host}. If it is on Tailscale, is Tailscale on for this phone?',
      SshCause.refused => 'Nothing answered SSH on ${target.host} port ${target.port}.',
      SshCause.unroutable => 'This phone cannot find ${target.host}. Check the address.',
      _ => 'The connection to ${target.host} failed. Try again in a moment.',
    };

SshFailureView _hostView(String slug, String message) {
  final details = '$slug\n$message';
  const route = RouteState.lotusUnreached;
  return switch (slug) {
    'host_not_running' => SshFailureView(
        title: 'Lotus is not running there',
        body: 'You are logged in. The Lotus host on the server did not answer. Start it, then try again.',
        route: route,
        command: 'sudo systemctl start lotus-host',
        commandNote: 'On the server',
        details: details,
      ),
    'facade_unbound' || 'loopback_bind' => SshFailureView(
        title: 'Lotus is not open to phones',
        body: 'Set LOTUS_MOBILE_BIND in /etc/lotus-host.env to an address this phone can reach, '
            'then restart it.',
        route: route,
        command: 'sudo systemctl restart lotus-host',
        commandNote: 'After editing the file',
        details: details,
      ),
    'secret_refused' || 'no_admin_secret' => SshFailureView(
        title: 'Lotus refused to make a code',
        body: 'Its admin secret is missing or out of date. Running the installer again fixes it.',
        route: route,
        command: _reinstall,
        commandNote: 'In the Lotus checkout on the server',
        details: details,
      ),
    _ when message.contains('not found') => SshFailureView(
        title: 'lotus-pair is not installed',
        body: 'The server has no lotus-pair command yet. Running the installer again adds it.',
        route: route,
        command: _reinstall,
        commandNote: 'In the Lotus checkout on the server',
        details: details,
      ),
    _ => SshFailureView(
        title: 'The server answered something unexpected',
        body: 'Pocket logged in, but could not read a pairing code from the reply.',
        route: route,
        details: details,
      ),
  };
}
