import '../features/shared/host_label.dart';
import '../hosts/credentials.dart';
import '../hosts/host_registry.dart';
import '../models/host_id.dart';

/// The operator-facing name of a host, or **empty when naming it says nothing**.
/// With one paired machine every row would carry the same long hostname, so it is dropped.
/// Decided here once because three screens print it.
String hostLabelFor(
  HostId host, {
  required Credentials credentials,
  required HostRegistry registry,
}) => hostQualifier(
  // The operator's name for the machine wins over the machine's name for itself.
  // A nickname is only ever set deliberately, so the moment one exists it is the
  // more useful of the two — and it is the short one (`issues/11`).
  credentials.deviceFor(host)?.nickname ??
      registry.statusOf(host)?.host.label ??
      host.value,
  pairedHosts: registry.hosts.length,
);
