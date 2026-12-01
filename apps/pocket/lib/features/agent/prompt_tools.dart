import '../../models/runner_family.dart';
import 'widgets/prompt_box.dart';

/// The prompt box's tools: what this agent reads, for what it is doing now.
///
/// A failed send offers only to try again; the text is still in the field.
List<PromptTool> promptTools(String? provider, PromptState state, {required bool failed}) {
  if (failed) return const [_retry];
  if (!readsAgentTools(provider)) return _plain;
  return switch (state) {
    PromptState.working => const [_stop],
    PromptState.asking => const [_escape],
    PromptState.idle || PromptState.unknown => _agent,
  };
}

/// The closed box's tools (#341): only what acts on the pane now. Idle shows none.
List<PromptTool> closedTools(PromptState state, {required bool failed}) => switch (state) {
  _ when failed => const [_retry],
  PromptState.working => const [_stop],
  PromptState.asking => const [_escape],
  _ => const [],
};

const _retry = PromptTool('↻', hint: 'retry', resend: true, semantics: 'Retry');
const _stop = PromptTool('esc', hint: 'stop', bytes: '\x1b', urgent: true, semantics: 'Stop');
const _escape = PromptTool('esc', bytes: '\x1b', semantics: 'Escape');
/// Runners whose TUI reads `/`, `@` and `!` itself, and stops a turn on Esc. Codex checked
/// on v0.172 (#345): `/` lists commands, `@` finds files, `!` runs a shell line at once.
bool readsAgentTools(String? provider) => const {RunnerFamily.claude, RunnerFamily.codex}.contains(RunnerFamily.of(provider));

const _agent = [
  PromptTool('/', hint: 'cmd', insert: '/', semantics: 'Command'),
  PromptTool('@', hint: 'file', insert: '@', semantics: 'File'),
  PromptTool('!', hint: 'shell', shell: true, semantics: 'Shell command'),
];
const _plain = [_escape, PromptTool('^C', bytes: '\x03', semantics: 'Interrupt')];
