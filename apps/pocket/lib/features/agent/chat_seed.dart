import '../../data/agent_view.dart';
import '../../data/live_conversation.dart';
import '../../models/host_id.dart';

/// Where Chat's history comes from when a page opens: one conversation, one derivation.
///
/// The host's own turns win wherever served, because their part ids match its live lane;
/// seeding from entries beside a native-parts runner drew every prompt twice. Entries stay
/// the fallback: there is no minimum host version (`contract/README.md`).
void seedChat(LiveConversation live, CellRef ref, AgentView view) {
  final turns = view.conversation;
  if (turns != null) {
    live.seed(ref, turns);
    return;
  }
  final entries = view.transcript?.entries;
  if (entries != null) live.seedEntries(ref, entries);
}
