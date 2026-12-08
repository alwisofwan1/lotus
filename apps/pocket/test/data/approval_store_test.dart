import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/data/approval_store.dart';
import 'package:lotus_pocket/models/approval.dart';
import 'package:lotus_pocket/models/host_id.dart';

const mac = HostId('mac');
const vps = HostId('vps');

Approval card(String id, {HostId host = mac, int at = 0}) => Approval(
      host: host,
      id: id,
      chat: 'LotusBot',
      at: DateTime.fromMillisecondsSinceEpoch(at),
      tool: 'lotus_chat_merge',
      title: 'Merge',
      target: 'Fix login',
    );

void main() {
  testWidgets('reads every host while started, oldest card first, and stops when stopped', (tester) async {
    final answers = <HostId, List<Approval>?>{
      mac: [card('b', at: 20)],
      vps: [card('a', host: vps, at: 10)],
    };
    var reads = 0;
    final store = ApprovalStore(
      hosts: () => [mac, vps],
      read: (host) async {
        reads++;
        return answers[host];
      },
    );

    store.start();
    await tester.pump();
    expect(store.waiting.map((a) => a.id), ['a', 'b']);

    answers[vps] = [];
    await tester.pump(ApprovalStore.every);
    expect(store.waiting.map((a) => a.id), ['b']);

    store.stop();
    final before = reads;
    await tester.pump(ApprovalStore.every * 3);
    expect(reads, before);
  });

  testWidgets('a host that cannot be read keeps its last cards, and an answered card leaves at once', (tester) async {
    List<Approval>? answer = [card('a')];
    final store = ApprovalStore(hosts: () => [mac], read: (_) async => answer);

    store.start();
    await tester.pump();
    answer = null;
    await tester.pump(ApprovalStore.every);
    expect(store.waiting.map((a) => a.id), ['a']);

    var told = 0;
    store.addListener(() => told++);
    store.forget(store.waiting.single);
    expect(store.waiting, isEmpty);
    expect(told, 1);
    store.stop();
  });

  testWidgets('a host that was unpaired loses its cards', (tester) async {
    var hosts = [mac];
    final store = ApprovalStore(hosts: () => hosts, read: (_) async => [card('a')]);

    store.start();
    await tester.pump();
    hosts = [];
    await tester.pump(ApprovalStore.every);
    expect(store.waiting, isEmpty);
    store.stop();
  });
}
