/// Orders whole-fleet snapshots from one host (contract/README.md, "Fleet ordering").
///
/// [epoch] changes on every host start, so a restarted host's low [seq] is never taken
/// for an old one.
class FleetStamp {
  const FleetStamp({required this.epoch, required this.seq});

  final String epoch;
  final int seq;

  /// Null when the host sent no stamp: an older host, taken as before.
  static FleetStamp? fromJson(Map<String, Object?> json) {
    final epoch = json['fleetEpoch'];
    final seq = json['fleetSeq'];
    if (epoch is! String || seq is! int) return null;
    return FleetStamp(epoch: epoch, seq: seq);
  }

  bool isOlderThan(FleetStamp other) => epoch == other.epoch && seq < other.seq;

  @override
  bool operator ==(Object other) => other is FleetStamp && other.epoch == epoch && other.seq == seq;

  @override
  int get hashCode => Object.hash(epoch, seq);

  @override
  String toString() => 'FleetStamp($epoch#$seq)';
}
