import 'host_id.dart';

/// A LotusBot approval card waiting in a desktop Chat (#392): Approve or Reject from Needs you.
class Approval {
  const Approval({
    required this.host,
    required this.id,
    required this.chat,
    required this.at,
    required this.tool,
    required this.title,
    required this.target,
    this.reason,
    this.avatar,
  });

  final HostId host;
  final String id;

  /// The chat that asks: LotusBot, or a chat it started.
  final String chat;
  final DateTime at;
  final String tool;

  /// What would happen, e.g. "Merge “Fix login” into this chat's branch".
  final String title;
  final String target;
  final String? reason;

  /// LotusBot's own card: its avatar, one emoji or its name's initial (#383). Null for other chats.
  final String? avatar;

  factory Approval.fromJson(Map<String, Object?> json, {required HostId host}) => Approval(
        host: host,
        id: json['id']! as String,
        chat: json['chat']! as String,
        at: DateTime.fromMillisecondsSinceEpoch((json['at']! as num).toInt()),
        tool: json['tool']! as String,
        title: json['title']! as String,
        target: json['target']! as String,
        reason: json['reason'] as String?,
        avatar: json['avatar'] as String?,
      );

  /// `GET /m/approvals`; a host without desktop Chat lists none.
  static List<Approval> listFromJson(Map<String, Object?> json, {required HostId host}) =>
      (json['approvals']! as List<Object?>)
          .map((a) => Approval.fromJson(a! as Map<String, Object?>, host: host))
          .toList(growable: false);
}
