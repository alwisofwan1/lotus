/// Where Pocket logs in over SSH: `user@host[:port]`, the form every SSH client accepts.
class SshTarget {
  const SshTarget({required this.user, required this.host, this.port = 22});

  final String user;
  final String host;
  final int port;

  /// Host keys belong to a machine and port, never to a login on it.
  String get knownHostKey => '$host:$port';

  @override
  String toString() {
    final shownHost = host.contains(':') ? '[$host]' : host;
    return port == 22 ? '$user@$shownHost' : '$user@$shownHost:$port';
  }
}

sealed class SshTargetReading {
  const SshTargetReading();
}

class SshTargetReadable extends SshTargetReading {
  const SshTargetReadable(this.target);

  final SshTarget target;
}

class SshTargetUnreadable extends SshTargetReading {
  const SshTargetUnreadable(this.reason);

  final String reason;
}

final RegExp _shape = RegExp(r'^([^@\s]+)@(\[[^\]\s]+\]|[^:\s@\[\]]+)(?::(\d+))?$');

SshTargetReading readSshTarget(String text) {
  final match = _shape.firstMatch(text.trim());
  if (match == null) {
    return const SshTargetUnreadable('Type it as user@host, for example dev@100.64.0.10.');
  }
  var host = match.group(2)!;
  if (host.startsWith('[')) host = host.substring(1, host.length - 1);
  final portText = match.group(3);
  final port = portText == null ? 22 : int.tryParse(portText);
  if (port == null || port < 1 || port > 65535) {
    return const SshTargetUnreadable('The port must be a number from 1 to 65535.');
  }
  return SshTargetReadable(SshTarget(user: match.group(1)!, host: host, port: port));
}

/// A server's host key as `ssh-keygen -l` names it: type plus `SHA256:…` fingerprint.
class SshHostKey {
  const SshHostKey({required this.type, required this.fingerprint});

  final String type;
  final String fingerprint;

  @override
  bool operator ==(Object other) =>
      other is SshHostKey && other.type == type && other.fingerprint == fingerprint;

  @override
  int get hashCode => Object.hash(type, fingerprint);
}

/// Why no command ran. In `models/` so a screen can word it without reaching `core/`.
enum SshCause { refused, timedOut, unroutable, authRefused, hostKeyRejected, unknown }
