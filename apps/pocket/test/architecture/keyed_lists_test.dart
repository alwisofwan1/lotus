import 'package:flutter_test/flutter_test.dart';

import 'layering_test.dart' show blank, dartFiles;

/// A builder list matches row state by position unless it can find a row by key.
///
/// Found live 2026-11-30: `CellList` had no keys, so a closed row's collapsed state passed
/// to the next agent and the list showed 1 or 0 rows. A new builder list must either find
/// its rows by key (`findChildIndexCallback`) or say here why position is safe.
const Map<String, String> positionIsSafe = {
  'lib/features/agent/agent_screen.dart': 'the pages are frozen when the pager opens (`_refs`)',
  'lib/features/agent/widgets/chat_view.dart':
      'rows hold no state but a cosmetic sweep; what is opened lives in ChatView, by id',
  'lib/features/home/projects_screen.dart': 'ProjectRow is stateless',
  'lib/features/home/widgets/setup_sheet.dart': 'stateless rows over a list fixed while the sheet is open',
  'lib/features/agent/plan_limit_actions.dart': 'plain ListTiles over a list fixed while the sheet is open',
  'lib/features/agent/widgets/picker_sheet.dart': 'stateless rows for / and @; a keystroke rebuilds the whole list',
  'lib/features/agent/widgets/earlier_list.dart': 'stateless rows over a list fixed while it is open',
};

final RegExp findsByKey = RegExp(r'(?<![\w$])findChildIndexCallback\s*:');

final RegExp builderList = RegExp(
  r'\b(?:ListView\.builder|ListView\.separated|PageView\.builder|SliverChildBuilderDelegate|SliverList\.builder)\(',
);

/// The source of the call that opens at [open], up to its closing parenthesis.
String callAt(String src, int open) {
  var depth = 0;
  for (var i = open; i < src.length; i++) {
    if (src[i] == '(') depth++;
    if (src[i] == ')' && --depth == 0) return src.substring(open, i + 1);
  }
  return src.substring(open);
}

void main() {
  test('every builder list finds its rows by key, or says why it need not', () {
    final unkeyed = <String>[];
    for (final f in dartFiles('lib')) {
      final path = f.path.replaceAll(r'\', '/');
      if (positionIsSafe.containsKey(path)) continue;
      final src = blank(f.readAsStringSync());
      for (final m in builderList.allMatches(src)) {
        if (!findsByKey.hasMatch(callAt(src, m.end - 1))) {
          final line = '\n'.allMatches(src.substring(0, m.start)).length + 1;
          unkeyed.add('$path:$line  ${m.group(0)}');
        }
      }
    }
    expect(unkeyed, isEmpty,
        reason: 'key the rows and add findChildIndexCallback (see cell_list.dart), '
            'or add the file to positionIsSafe with the reason:\n${unkeyed.join('\n')}');
  });

  test('every file marked safe still has a builder list', () {
    final stale = [
      for (final path in positionIsSafe.keys)
        if (!dartFiles('lib').any((f) =>
            f.path.replaceAll(r'\', '/') == path && builderList.hasMatch(blank(f.readAsStringSync()))))
          path,
    ];
    expect(stale, isEmpty, reason: 'remove these from positionIsSafe:\n${stale.join('\n')}');
  });

  test('the scan sees an unkeyed list and a keyed one', () {
    const unkeyed = 'ListView.builder(itemCount: 3, itemBuilder: (c, i) => Row(i))';
    const keyed = 'ListView.builder(findChildIndexCallback: (k) => 0, itemBuilder: (c, i) => Row(i))';

    const renamed = 'ListView.builder(xfindChildIndexCallback: (k) => 0, itemBuilder: (c, i) => Row(i))';

    expect(findsByKey.hasMatch(callAt(unkeyed, unkeyed.indexOf('('))), isFalse);
    expect(findsByKey.hasMatch(callAt(renamed, renamed.indexOf('('))), isFalse);
    expect(findsByKey.hasMatch(callAt(keyed, keyed.indexOf('('))), isTrue);
  });
}
