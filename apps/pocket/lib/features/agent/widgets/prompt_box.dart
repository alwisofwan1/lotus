import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../app/theme/theme.dart';
import '../../shared/field_glyphs.dart';
import '../../shared/glyphs.dart';
import '../../shared/tactile.dart';
import '../../../data/mutation_outcome.dart';
import '../../../models/file_mention.dart';
import '../../../models/slash_command.dart';
import '../at_filter.dart';
import '../prompt_draft.dart';
import '../slash_filter.dart';
import '../../../data/sent_history.dart';
import 'at_picker.dart';
import 'earlier_list.dart';
import 'shell_note.dart';
import 'slash_picker.dart';
import 'tool_glyphs.dart';

part 'prompt_box_closed.dart';
part 'prompt_box_notes.dart';

/// The box's clock for `working 0:14`; a test sets it, since fake time leaves `now` alone.
@visibleForTesting
DateTime Function() promptClock = DateTime.now;

/// The `@` list's source: `q` searches the agent's folder, `dir` lists one folder.
typedef LoadMentions = Future<FileMentions?> Function({String q, String dir});

/// What the agent is doing, as the box's title says it.
enum PromptState { unknown, idle, working, asking }

/// What the page lends the terminal to show a prompt box while keys are on. Null keeps
/// the raw key bar, as before.
@immutable
class PromptLink {
  const PromptLink({
    required this.draft,
    required this.title,
    required this.state,
    required this.send,
    required this.rawKeys,
    required this.onRawKeys,
    this.agent,
    this.rows = 0,
    this.commands,
    this.mentions,
    this.folder,
    this.verifying,
    this.earlier,
    this.onSent,
  });

  /// Owned by the page, so a draft outlives a switch to raw keys or to Chat.
  final TextEditingController draft;
  final String title;
  final String? agent;
  final PromptState state;

  /// Sends the writes in order; the first outcome that did not land, or [MutationSent].
  final Future<MutationOutcome> Function(List<String> writes) send;

  /// True while the fingerprint prompt is up, so the title can say what the send waits for.
  final ValueListenable<bool>? verifying;

  /// The operator picked raw keys: the key bar shows instead of the box.
  final bool rawKeys;
  final VoidCallback onRawKeys;

  /// The pane's bottom rows the box may cover (`promptRows`).
  final int rows;

  /// The pane's slash commands, for the `/` list; null where the host lists none.
  final Future<List<SlashCommand>?> Function()? commands;

  /// Files and subagents for the `@` list; null where the host lists none.
  final LoadMentions? mentions;

  /// Where the agent runs, said above the box in shell mode.
  final String? folder;

  /// `↑ earlier`: what this phone sent to the pane, newest first; [onSent] records one.
  final List<SentLine> Function()? earlier;
  final ValueChanged<String>? onSent;
}

/// A tool in the box's bottom row: text put into the field, or bytes sent to the pane.
@immutable
class PromptTool {
  const PromptTool(
    this.label, {
    this.hint,
    this.insert,
    this.bytes,
    this.resend = false,
    this.urgent = false,
    this.shell = false,
    required this.semantics,
  });

  final String label;
  final String? hint;

  /// Typed into the field at the caret; the operator still sends it.
  final String? insert;

  /// Sent to the pane at once, as a key would be.
  final String? bytes;

  /// Sends the field again, after a send that did not reach the pane.
  final bool resend;

  /// Stops the agent: drawn in the error tone.
  final bool urgent;

  /// Turns the box's shell mode on, or off when it is on.
  final bool shell;
  final String semantics;
}

/// The prompt, drawn as a TUI box: its title on the border, `❯` at the start of the line,
/// the tools inside. A native field, so the phone's keyboard keeps suggestions, glide and
/// voice; nothing reaches the pane until ↑.
class PromptBox extends StatefulWidget {
  const PromptBox({
    required this.controller,
    required this.focusNode,
    required this.title,
    required this.state,
    required this.tools,
    required this.sending,
    required this.onSend,
    required this.onKey,
    required this.onRawKeys,
    required this.onHide,
    this.agent,
    this.failed = false,
    this.failReason,
    this.verifying = false,
    this.loadCommands,
    this.loadMentions,
    this.shellMode = false,
    this.folder,
    this.closed = false,
    this.onOpen,
    this.onFind,
    this.onLook,
    this.lookOn = false,
    this.above,
    this.pending = const [],
    this.queued = 0,
    this.paneText,
    this.onClearPane,
    this.onUsePane,
    this.loadEarlier,
    super.key,
  });

  final TextEditingController controller;
  final FocusNode focusNode;

  /// The pane's name; the header steps away while the box is up, so it is said here.
  final String title;
  final String? agent;
  final PromptState state;
  final List<PromptTool> tools;
  final bool sending;

  /// The last send did not reach the pane; the text is still in the field.
  final bool failed;

  /// Why, in a few words (`failWord`), said after "not sent" in the title.
  final String? failReason;

  /// The send waits on the fingerprint prompt.
  final bool verifying;
  final VoidCallback onSend;
  final ValueChanged<String> onKey;
  final VoidCallback onRawKeys;
  final VoidCallback onHide;

  /// The pane's slash commands, asked for the first time the box starts with `/`. Null, or
  /// an answer of null, keeps `/` a plain character.
  final Future<List<SlashCommand>?> Function()? loadCommands;

  /// Asked while the caret is in an `@word`. Null, or an answer of null, keeps `@` plain.
  final LoadMentions? loadMentions;

  /// The runner reads a leading `!` as a shell command (Claude): the box shows that mode.
  final bool shellMode;
  final String? folder;

  /// The height the box takes with one line of text, margins included. The terminal is
  /// laid out against this; a taller box (more lines) floats over the output instead.
  static const double restHeight = 108;

  /// Keyboard down: one line, no field (#341). [onOpen] turns keys on; [above] is drawn
  /// where the `/` list goes, for the `Aa` panel.
  final bool closed;
  final VoidCallback? onOpen;
  final VoidCallback? onFind;
  final VoidCallback? onLook;
  final bool lookOn;
  final Widget? above;

  /// Sent, not yet drawn by the pane: dim, with a spinner, until the echo shows (#343).
  final List<String> pending;

  /// Messages the agent holds for its next turn.
  final int queued;

  /// Text typed in the pane itself and not sent; [onUsePane] moves it into the box.
  final String? paneText;
  final VoidCallback? onClearPane;
  final VoidCallback? onUsePane;

  /// What this phone sent here before: `↑ earlier` shows in an empty box when there is any.
  final List<SentLine> Function()? loadEarlier;

  /// The closed line's own height, and the whole closed box with its margins and border:
  /// the terminal stops this far up, so the closed box covers no rows.
  static const double closedRow = 56;
  static const double closedHeight = closedRow + 12 + 8 + 2;

  @override
  State<PromptBox> createState() => _PromptBoxState();
}

class _PromptBoxState extends State<PromptBox> {
  /// When this box first saw the agent working; the phone's clock, not the host's.
  DateTime? _since;
  Timer? _clock;

  List<SlashCommand>? _commands;
  bool _askedCommands = false;

  /// The command last picked, whose hint shows while the box holds just its name.
  SlashCommand? _picked;

  /// The `↑ earlier` list while it is open; typing closes it.
  List<SentLine>? _earlier;

  void _setEarlier(List<SentLine>? lines) => setState(() => _earlier = lines);

  /// The host's last `@` answer, and the `@word` it answered.
  FileMentions? _mentions;
  AtToken? _mentionsFor;
  String? _atKey;
  Timer? _atWait;
  int _atAsk = 0;

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_changed);
    _watchClock();
  }

  @override
  void didUpdateWidget(PromptBox old) {
    super.didUpdateWidget(old);
    _watchClock();
    if (old.controller == widget.controller) return;
    old.controller.removeListener(_changed);
    widget.controller.addListener(_changed);
  }

  @override
  void dispose() {
    _clock?.cancel();
    _atWait?.cancel();
    widget.controller.removeListener(_changed);
    super.dispose();
  }

  /// The `0:14` after `working` is the only motion in the box: it moves once a second.
  void _watchClock() {
    if (widget.state != PromptState.working) {
      _clock?.cancel();
      _clock = null;
      _since = null;
      return;
    }
    _since ??= promptClock();
    _clock ??= Timer.periodic(const Duration(seconds: 1), (_) => _changed());
  }

  String get _elapsed {
    final since = _since;
    if (since == null) return '';
    final s = promptClock().difference(since).inSeconds;
    return ' ${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')}';
  }

  void _changed() {
    if (widget.controller.text.isNotEmpty) _earlier = null;
    final slash = widget.controller.text.startsWith('/');
    if (slash && !_askedCommands && widget.loadCommands != null) unawaited(_fetchCommands());
    // A list that never came is asked again on the next `/`, not on every keystroke.
    if (!slash && _commands == null) _askedCommands = false;
    _watchAt();
    setState(() {});
  }

  static String _keyOf(AtToken token) => token.isFolder ? 'dir:${token.query}' : 'q:${token.query}';

  /// Asks the host again when the `@word` changes; a typed word waits for a pause first.
  void _watchAt() {
    final load = widget.loadMentions;
    final token = load == null ? null : atToken(widget.controller.value);
    final key = token == null ? null : _keyOf(token);
    if (key == _atKey) return;
    _atKey = key;
    _atWait?.cancel();
    if (token == null || load == null) return;
    final ask = ++_atAsk;
    Future<void> fetch() async {
      final answer = await (token.isFolder ? load(dir: token.query) : load(q: token.query));
      // A slow answer to an older word must not replace a newer one.
      if (!mounted || ask != _atAsk) return;
      setState(() {
        _mentions = answer;
        _mentionsFor = token;
      });
    }

    if (token.isFolder) {
      unawaited(fetch());
    } else {
      _atWait = Timer(const Duration(milliseconds: 150), () => unawaited(fetch()));
    }
  }

  void _replaceAt(AtToken token, String text) {
    final c = widget.controller;
    c.value = TextEditingValue(
      text: c.text.replaceRange(token.start, token.end, text),
      selection: TextSelection.collapsed(offset: token.start + text.length),
    );
    widget.focusNode.requestFocus();
  }

  void _pickAt(AtToken token, AtRow row) {
    Tactile.chose();
    if (row.kind != AtKind.agent) AtRecent.note(widget.title, row.insert);
    // A folder opens: no space, so the list stays and shows what is inside.
    _replaceAt(token, row.kind == AtKind.folder ? '@${row.insert}' : '@${row.insert} ');
  }

  void _upAt(AtToken token) {
    Tactile.chose();
    final trimmed = token.query.substring(0, token.query.length - 1);
    final slash = trimmed.lastIndexOf('/');
    _replaceAt(token, '@${slash < 0 ? '' : trimmed.substring(0, slash + 1)}');
  }

  /// While the host answers a new `@word`, the last answer stays on screen, so the list
  /// never blinks shut between keystrokes. A typed word narrows it at once.
  Widget? _atPicker() {
    final m = _mentions;
    final answered = _mentionsFor;
    final now = atToken(widget.controller.value);
    if (m == null || answered == null || now == null || !widget.focusNode.hasFocus) return null;
    final recent = AtRecent.of(widget.title);
    var token = now;
    var rows = atRows(m, now, recent: recent);
    if (_keyOf(now) != _keyOf(answered)) {
      final narrowed = now.isFolder
          ? const <AtRow>[]
          : [
              for (final r in rows)
                if (r.insert.toLowerCase().contains(now.query.toLowerCase())) r,
            ];
      if (narrowed.isNotEmpty) {
        rows = narrowed;
      } else {
        // Still where the host last answered: its folder, at the caret's place.
        token = AtToken(now.start, now.end, answered.query);
        rows = atRows(m, token, recent: recent);
      }
    }
    return AtPicker(
      rows: rows,
      token: token,
      total: m.total,
      runner: _runner,
      onPick: (row) => _pickAt(token, row),
      onUp: () => _upAt(token),
    );
  }

  Future<void> _fetchCommands() async {
    _askedCommands = true;
    final list = await widget.loadCommands!();
    if (mounted && list != null) setState(() => _commands = list);
  }

  String get _runner => widget.agent ?? 'agent';

  void _pick(SlashCommand command) {
    Tactile.chose();
    SlashRecent.note(_runner, command.name);
    final text = '/${command.name} ';
    _picked = command;
    widget.controller.value = TextEditingValue(text: text, selection: TextSelection.collapsed(offset: text.length));
    widget.focusNode.requestFocus();
  }

  Widget? _picker() {
    if (_atPicker() case final at?) return at;
    final commands = _commands;
    if (commands == null || !widget.focusNode.hasFocus) return null;
    final query = slashQuery(widget.controller.text);
    if (query == null) return null;
    return SlashPicker(
      rows: slashRows(commands, query, recent: SlashRecent.of(_runner)),
      query: query,
      total: commands.length,
      runner: _runner,
      onPick: _pick,
    );
  }

  bool get _shell => widget.shellMode && isShellDraft(widget.controller.text);

  bool get _canSend {
    final text = widget.controller.text.trim();
    return !widget.sending && text.isNotEmpty && !(_shell && text == '!');
  }

  static const _exitShell = PromptTool('exit', hint: 'shell', shell: true, semantics: 'Leave shell mode');

  /// The `!` goes first, never at the caret: only a leading one is a shell command.
  void _toggleShell() {
    Tactile.chose();
    final text = widget.controller.text;
    final next = _shell ? text.substring(1) : '!$text';
    widget.controller.value = TextEditingValue(text: next, selection: TextSelection.collapsed(offset: next.length));
    widget.focusNode.requestFocus();
  }

  void _insert(String text) {
    Tactile.chose();
    final c = widget.controller;
    final sel = c.selection.isValid ? c.selection : TextSelection.collapsed(offset: c.text.length);
    c.value = TextEditingValue(
      text: c.text.replaceRange(sel.start, sel.end, text),
      selection: TextSelection.collapsed(offset: sel.start + text.length),
    );
    widget.focusNode.requestFocus();
  }

  Color _tone(AppTokens t) => switch (widget.state) {
    _ when widget.failed => t.error,
    PromptState.asking => t.waiting,
    _ => t.live,
  };

  String get _status => switch (widget.state) {
    _ when widget.failed => widget.failReason == null ? 'not sent' : 'not sent, ${widget.failReason}',
    _ when widget.verifying => 'waiting for fingerprint',
    _ when widget.sending => 'sending',
    PromptState.idle => 'idle',
    PromptState.working => 'working$_elapsed',
    PromptState.asking => 'needs you',
    PromptState.unknown => '',
  };

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final tone = _tone(t);
    if (widget.controller case final PromptDraft draft) draft.shellMode = widget.shellMode;
    final shell = _shell;
    final magenta = context.terminalPalette[TermRole.magenta];
    final border = widget.failed || widget.state == PromptState.asking
        ? tone.withValues(alpha: 0.55)
        : shell
        ? magenta.withValues(alpha: 0.55)
        : (widget.focusNode.hasFocus ? t.text.withValues(alpha: 0.26) : t.lineStrong);

    // No solid band behind the box: the glow below fades the output into it, as a TUI's
    // own frame would, and a taller draft covers lines without a hard cut. The `/` list sits
    // on top and floats over the output too: the box is pinned to the bottom.
    final picker = widget.closed
        ? widget.above
        : _picker() ?? (shell && widget.focusNode.hasFocus ? ShellNote(folder: widget.folder, agent: widget.agent) : null);
    final box = Padding(
      // One key and one place in the tree, list or no list: a field built anew loses focus,
      // and the phone closes its keyboard.
      key: const ValueKey('prompt-box'),
      padding: const EdgeInsets.fromLTRB(8, 12, 8, 8),
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          AnimatedContainer(
            duration: const Duration(milliseconds: 200),
            curve: Curves.easeOutQuint,
            decoration: BoxDecoration(
              color: shell ? Color.alphaBlend(magenta.withValues(alpha: 0.06), t.bg) : t.bg,
              borderRadius: context.shape.radius(ShapeRole.block),
              border: Border.all(color: border),
              boxShadow: [BoxShadow(color: t.termBg, offset: const Offset(0, -14), blurRadius: 24, spreadRadius: 6)],
            ),
            child: widget.closed
                ? _closedLine(t, tone)
                : AnimatedSize(
                    duration: const Duration(milliseconds: 180),
                    curve: Curves.easeOutQuart,
                    alignment: Alignment.bottomCenter,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        // `↑ earlier` grows inside the box, above the field (#344).
                        if (_earlier case final lines? when widget.controller.text.isEmpty)
                          EarlierList(lines: lines, onPick: _pickEarlier),
                        _line(t, tone),
                        _toolRow(t),
                      ],
                    ),
                  ),
          ),
          Positioned(left: 12, top: -9, child: _legend(t, tone)),
          if (_aside(t) case final aside?) Positioned(right: 12, top: -9, child: aside),
        ],
      ),
    );
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AnimatedSize(
          duration: const Duration(milliseconds: 180),
          curve: Curves.easeOutQuart,
          alignment: Alignment.bottomCenter,
          child: picker ?? const SizedBox(width: double.infinity),
        ),
        for (final text in widget.pending) PendingEcho(text: text),
        if (widget.paneText case final text? when !widget.closed)
          PaneNote(text: text, onClear: widget.onClearPane, onUse: widget.onUsePane),
        box,
      ],
    );
  }

  Widget _line(AppTokens t, Color tone) => Padding(
    padding: const EdgeInsets.fromLTRB(14, 14, 14, 4),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // In shell mode the field's own `!` stands where `❯` was (`PromptDraft`).
        if (!_shell) ...[
          Text(
            '❯',
            style: t.mono.copyWith(fontSize: 15, height: 22 / 15, fontWeight: FontWeight.w600, color: tone),
          ),
          const SizedBox(width: 8),
        ],
        Expanded(
          child: _withHint(t, _hardwareEnter(TextField(
            controller: widget.controller,
            focusNode: widget.focusNode,
            minLines: 1,
            maxLines: 5,
            keyboardType: TextInputType.multiline,
            // A shell wants what was typed: no capital, no autocorrect.
            textCapitalization: _shell ? TextCapitalization.none : TextCapitalization.sentences,
            autocorrect: !_shell,
            enableSuggestions: !_shell,
            cursorColor: _shell ? context.terminalPalette[TermRole.magenta] : t.live,
            style: _fieldStyle(t),
            decoration: InputDecoration.collapsed(
              hintText: _placeholder,
              hintStyle: t.ui.copyWith(fontSize: 15, height: 22 / 15, color: t.muted),
            ),
          ))),
        ),
      ],
    ),
  );

  String get _placeholder => switch (widget.state) {
    PromptState.working => 'Add to the queue',
    PromptState.asking => 'Or tell ${widget.title} what to do',
    _ => 'Message ${widget.title}',
  };

  TextStyle _fieldStyle(AppTokens t) => t.ui.copyWith(fontSize: 15, height: 22 / 15, color: t.text);

  /// A picked command's `[PR number]`, grey after the caret. Not text: typing replaces it,
  /// and ↑ with nothing typed sends only the command.
  Widget _withHint(AppTokens t, Widget field) {
    final picked = _picked;
    final text = widget.controller.text;
    final shellEmpty = _shell && text == '!';
    final hint = shellEmpty ? 'Run a command' : picked?.hint;
    // Always the same Stack around the field: wrapping it only while a hint shows would
    // build the field anew, and the phone would close its keyboard.
    if (hint == null || (!shellEmpty && text != '/${picked?.name} ')) return Stack(children: [field]);
    final span = shellEmpty
        ? PromptDraft.shellSpan(context, text, _fieldStyle(t))
        : TextSpan(text: text, style: _fieldStyle(t));
    final width = (TextPainter(text: span, textDirection: TextDirection.ltr)..layout()).width;
    return Stack(children: [
      field,
      Positioned(
        left: width + 2,
        top: 0,
        right: 0,
        child: IgnorePointer(
          child: Text(
            hint,
            key: ValueKey(shellEmpty ? 'shell-hint' : 'slash-hint'),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: t.mono.copyWith(fontSize: 14, height: 22 / 14, color: t.muted),
          ),
        ),
      ),
    ]);
  }

  /// Under [_hintWidth] a row of three or more tools drops its words and keeps its marks.
  static const double _hintWidth = 420;

  /// Narrower than this, the key cap drops its word and keeps its mark.
  static const double _keysWordWidth = 360;

  /// In shell mode `/ @ !` step aside for `exit`; stop and retry stay.
  List<PromptTool> get _tools =>
      _shell ? [...widget.tools.where((x) => x.insert == null && !x.shell), _exitShell] : widget.tools;

  Widget _toolRow(AppTokens t) => SizedBox(
    height: 48,
    child: Padding(
      // 20 in from the box, 29 from the screen: Android's back-swipe edge swallows the first
      // tap nearer than that (measured on the phone: lost at 36dp from the edge, kept at 42).
      padding: const EdgeInsets.fromLTRB(20, 0, 4, 4),
      child: LayoutBuilder(
        builder: (context, box) => Row(
          children: [
            ...?_earlierButton(t),
            for (final tool in _tools)
              _tool(t, tool, hints: _tools.length <= 2 || box.maxWidth >= _hintWidth),
            const Spacer(),
            _keysButton(t, word: box.maxWidth >= _keysWordWidth),
            _button(
              label: 'Hide keyboard',
              onTap: () {
                Tactile.chose();
                widget.onHide();
              },
              child: Chevron(color: t.muted, direction: ChevronDirection.down, size: 11, stroke: 1.6),
            ),
            const SizedBox(width: 2),
            _send(t),
          ],
        ),
      ),
    ),
  );

  Widget _tool(AppTokens t, PromptTool tool, {required bool hints}) => _button(
    label: tool.semantics,
    onTap: () {
      if (tool.insert case final text?) _insert(text);
      if (tool.shell) _toggleShell();
      if (tool.bytes case final bytes?) {
        Tactile.chose();
        widget.onKey(bytes);
      }
      if (tool.resend) {
        Tactile.sent();
        widget.onSend();
      }
    },
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          tool.label,
          style: t.mono.copyWith(
            fontSize: tool.label.length == 1 ? 15 : 13,
            fontWeight: FontWeight.w500,
            color: tool.urgent ? t.error : (tool.shell && _shell ? context.terminalPalette[TermRole.magenta] : t.muted),
          ),
        ),
        if (tool.hint case final hint? when hints) ...[
          const SizedBox(width: 5),
          Text(hint, style: t.ui.copyWith(fontSize: 12, color: tool.urgent ? t.error.withValues(alpha: 0.75) : t.muted)),
        ],
      ],
    ),
  );

  Widget _button({required String label, required VoidCallback onTap, required Widget child}) => Semantics(
    button: true,
    label: label,
    excludeSemantics: true,
    child: InkWell(
      onTap: onTap,
      borderRadius: context.shape.radius(ShapeRole.key),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minWidth: kMinHitTarget, minHeight: kMinHitTarget),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: Center(widthFactor: 1, child: child),
        ),
      ),
    ),
  );

  Widget _send(AppTokens t) {
    final on = _canSend;
    return Semantics(
      button: true,
      enabled: on,
      label: 'Send',
      excludeSemantics: true,
      child: GestureDetector(
        onTap: on
            ? () {
                Tactile.sent();
                widget.onSend();
              }
            : null,
        child: SizedBox(
          width: kMinHitTarget,
          height: kMinHitTarget,
          child: Center(
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 160),
              width: 36,
              height: 36,
              // A thin ring while there is nothing to send; a solid disc once there is.
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: on ? t.text : t.text.withValues(alpha: 0),
                border: Border.all(color: on ? t.text : t.lineStrong),
              ),
              alignment: Alignment.center,
              child: widget.sending
                  ? SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 1.6, color: t.dim))
                  : ArrowGlyph(color: on ? t.termBg : t.faint, size: 16, stroke: 2),
            ),
          ),
        ),
      ),
    );
  }
}
