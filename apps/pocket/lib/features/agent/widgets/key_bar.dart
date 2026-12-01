import 'package:flutter/material.dart';
import '../../../models/runner_family.dart';
import 'package:flutter/services.dart';
import 'package:xterm/xterm.dart';

import '../../../app/theme/theme.dart';
import '../../shared/tactile.dart';
import '../sticky_keys.dart';
import 'bar_key.dart';
import 'key_strip.dart';

/// Keys a phone keyboard does not have (#342): `● keys · esc · ctrl · ← drag → · ⏎`,
/// then a row that follows the runner, or the control keys while ctrl is held.
///
/// The emulator encodes every press; only `new line` ([BarKey.bytes]) is raw bytes.
class KeyBar extends StatefulWidget {
  const KeyBar({
    required this.terminal,
    required this.provider,
    required this.sticky,
    required this.onKeys,
    this.keysLabel = 'Keys off',
    super.key,
  });

  final Terminal terminal;

  /// `claude`, `codex`, a custom runner id, or null. Only the Claude family gets the
  /// TUI row; everything else is treated as a shell, which is the safer default — those
  /// keys do something everywhere.
  final String? provider;

  /// ctrl and alt, held for the next key or locked — owned by the terminal, because the
  /// phone's keyboard reads them too, and spent there when a byte leaves.
  final StickyKeys sticky;

  /// `● keys`: leaves raw keys — back to the prompt box where the pane has one, else keys off.
  final VoidCallback onKeys;

  /// What [onKeys] does, for a screen reader.
  final String keysLabel;

  /// The visible cap; its hit box adds 2px above and below to reach 44.
  static const double capHeight = 40;

  @override
  State<KeyBar> createState() => _KeyBarState();
}

class _KeyBarState extends State<KeyBar> {
  static const _stop = BarKey('stop', hint: '^C', char: 'c', ctrl: true, semantics: 'Stop, Control C');
  static const _pasteKey = BarKey('paste', semantics: 'Paste');

  /// What a Claude TUI reads that the phone's keyboard cannot type. `mode` cycles the
  /// permission mode, the key a Claude pane asks about most.
  static const List<BarKey> _claude = [
    _stop,
    BarKey('mode', hint: '⇧ tab', key: TerminalKey.tab, shift: true, semantics: 'Mode, Shift Tab'),
    BarKey('rewind', hint: 'esc esc', key: TerminalKey.escape, twice: true, semantics: 'Rewind, Escape twice'),
    // **Not `keyInput(enter, shift: true)`.** The keytab makes that `ESC O M`, and the
    // real `claude` CLI read it as Enter and sent a half-written prompt (measured in a
    // PTY, 2026-10-05). `ESC CR` — Option+Enter — breaks the line and sends nothing.
    BarKey('new line', hint: '⇧ ⏎', bytes: '\x1b\r', semantics: 'New line, Shift Enter'),
    _pasteKey,
  ];

  /// What a shell reads. `|` and `~` are gone: the phone keyboard types them.
  static const List<BarKey> _shell = [
    _stop,
    BarKey('tab', hint: '⇥', key: TerminalKey.tab, semantics: 'Tab'),
    BarKey('search', hint: '^R', char: 'r', ctrl: true, semantics: 'Search, Control R'),
    BarKey('exit', hint: '^D', char: 'd', ctrl: true, semantics: 'Exit, Control D'),
    _pasteKey,
  ];

  /// Row 2 while ctrl is held: the controls by name. stop is in every runner row already;
  /// alt closes the row (#342, option 1).
  static const List<BarKey> _control = [
    BarKey('search', hint: '^R', char: 'r', ctrl: true, semantics: 'Search, Control R'),
    BarKey('todos', hint: '^T', char: 't', ctrl: true, semantics: 'Todos, Control T'),
    BarKey('clear', hint: '^L', char: 'l', ctrl: true, semantics: 'Clear, Control L'),
    BarKey('suspend', hint: '^Z', char: 'z', ctrl: true, semantics: 'Suspend, Control Z'),
  ];

  bool get _isClaudeFamily => RunnerFamily.of(widget.provider).isClaudeFamily;

  void _press(BarKey k) {
    Tactile.chose();
    final terminal = widget.terminal;
    final sticky = widget.sticky;
    // The cap carries its own modifier where it names one — `^T` is Ctrl+T whether or
    // not the sticky ctrl is lit, because a key labelled with a modifier that then
    // needed the modifier would be a riddle.
    final ctrl = sticky.ctrlHeld || k.ctrl;
    final alt = sticky.altHeld;
    final shift = k.shift;

    if (k.bytes case final bytes?) {
      terminal.textInput(bytes);
    } else if (k.char case final char?) {
      // `charInput` only speaks modifiers: it encodes Ctrl-letter and Alt-letter and
      // **returns false without emitting anything** for a plain character (measured
      // against the package, `terminal.dart:265`). Plain text is `textInput`'s job, and
      // it is also the fallback for a combination the keytab has no encoding for.
      final handled = (ctrl || alt) && terminal.charInput(char.codeUnitAt(0), ctrl: ctrl, alt: alt);
      if (!handled) terminal.textInput(char);
    } else if (k.key case final key?) {
      terminal.keyInput(key, ctrl: ctrl, alt: alt, shift: shift);
      if (k.twice) terminal.keyInput(key, ctrl: ctrl, alt: alt, shift: shift);
    }
    // A cap is a key typed, so what was held for one key lets go — `charInput` passes
    // neither the wrapped handler nor `textInput`, which spend it for the other paths.
    sticky.spend();
  }

  /// Reads the clipboard into the pane, as a paste rather than as keystrokes.
  ///
  /// `Terminal.paste` wraps it in bracketed-paste markers when the program asked for
  /// them, which is what stops a shell from running every line of a multi-line paste as
  /// it arrives — the difference between pasting a command and pasting a script.
  Future<void> _paste() async {
    Tactile.chose();
    final data = await Clipboard.getData(Clipboard.kTextPlain);
    final text = data?.text;
    if (text == null || text.isEmpty) return;
    widget.terminal.paste(text);
    widget.sticky.spend();
  }

  void _arrow(TerminalKey key) {
    widget.terminal.keyInput(key);
    widget.sticky.spend();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return ListenableBuilder(
      listenable: widget.sticky,
      builder: (context, _) {
        final sticky = widget.sticky;
        final held = sticky.ctrlHeld;
        // With only alt held, the modifier cap says so — row 2 has gone back to the runner's
        // keys, and alt would otherwise be invisible while it waits for a key.
        final altOnly = sticky.altHeld && !held;
        return Container(
          decoration: BoxDecoration(
            color: t.termBg,
            border: Border(top: BorderSide(color: t.line)),
          ),
          padding: const EdgeInsets.fromLTRB(5, 4, 5, 4),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (sticky.lockHint)
                Padding(
                  padding: const EdgeInsets.fromLTRB(3, 2, 0, 4),
                  child: Text(
                    'ctrl locked · tap ctrl to release',
                    style: t.mono.copyWith(fontSize: 11, color: t.muted),
                  ),
                ),
              Row(
                children: [
                  _keysCap(t),
                  _cap(t, const BarKey('esc', key: TerminalKey.escape, semantics: 'Escape'), fixed: true),
                  altOnly
                      ? _modifier(t, 'alt', sticky.alt, () => sticky.tap(Modifier.alt))
                      : _modifier(t, 'ctrl', sticky.ctrl, () => sticky.tap(Modifier.ctrl)),
                  Expanded(child: KeyStrip(onArrow: _arrow, height: KeyBar.capHeight)),
                  _cap(t, const BarKey('⏎', key: TerminalKey.enter, semantics: 'Enter'), fixed: true),
                ],
              ),
              const SizedBox(height: 2),
              _row(held
                  ? [
                      for (final k in _control) _cap(t, k, hi: true),
                      _modifier(t, 'alt', sticky.alt, () => sticky.tap(Modifier.alt), fixed: false),
                    ]
                  : [
                      for (final k in _isClaudeFamily ? _claude : _shell)
                        _cap(t, k, onTap: identical(k, _pasteKey) ? _paste : null),
                    ]),
            ],
          ),
        );
      },
    );
  }

  /// Equal shares of the row: a thumb finds `stop` by where it is, not by how wide its word is.
  Widget _row(List<Widget> caps) => Row(children: [for (final c in caps) Expanded(child: c)]);

  /// A 40px cap inside a 44px hit box; the 3px sides make the 6px gap between caps.
  Widget _hit({
    required String label,
    required VoidCallback onTap,
    required Color fill,
    required Widget child,
    bool? toggled,
    double? width,
  }) =>
      Semantics(
        button: true,
        toggled: toggled,
        label: label,
        excludeSemantics: true,
        child: InkWell(
          onTap: onTap,
          borderRadius: context.shape.radius(ShapeRole.key),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 3, vertical: 2),
            child: Container(
              key: const ValueKey('cap'),
              width: width,
              constraints: const BoxConstraints(minHeight: KeyBar.capHeight),
              alignment: Alignment.center,
              padding: const EdgeInsets.symmetric(horizontal: 4),
              decoration: BoxDecoration(color: fill, borderRadius: context.shape.radius(ShapeRole.key)),
              child: child,
            ),
          ),
        ),
      );

  /// Row 1's fixed caps are this wide, so the strip gets the rest.
  static const double _fixedWidth = 46;

  Widget _cap(AppTokens t, BarKey k, {VoidCallback? onTap, bool hi = false, bool fixed = false}) => _hit(
        label: k.semantics ?? k.label,
        onTap: onTap ?? () => _press(k),
        fill: hi ? t.keyHi : t.key,
        width: fixed ? _fixedWidth : null,
        // Shrinks rather than wraps: `new line` is a little wide for a cap at 360dp.
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                k.label,
                style: fixed
                    ? t.mono.copyWith(fontSize: 13, color: t.text)
                    : t.ui.copyWith(fontSize: 12.5, fontWeight: FontWeight.w500, color: t.text),
              ),
              if (k.hint case final hint?)
                Text(hint, style: t.mono.copyWith(fontSize: 10, height: 1.2, color: t.muted)),
            ],
          ),
        ),
      );

  /// `● keys`: the mode you are in, and the way out of it.
  Widget _keysCap(AppTokens t) => Semantics(
        button: true,
        label: widget.keysLabel,
        excludeSemantics: true,
        child: InkWell(
          key: const ValueKey('keys-mode'),
          onTap: () {
            Tactile.toggled();
            widget.onKeys();
          },
          borderRadius: context.shape.radius(ShapeRole.key),
          child: SizedBox(
            height: KeyBar.capHeight + 4,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 7,
                    height: 7,
                    decoration: BoxDecoration(shape: BoxShape.circle, color: t.live),
                  ),
                  const SizedBox(width: 6),
                  Text('keys', style: t.ui.copyWith(fontSize: 13, fontWeight: FontWeight.w600, color: t.live)),
                ],
              ),
            ),
          ),
        ),
      );

  /// Held for one key reads raised; locked reads pressed in — the app spends its two
  /// colours on *you are needed* and *it failed*, and a modifier is neither.
  Widget _modifier(AppTokens t, String label, StickyState state, VoidCallback onTap, {bool fixed = true}) {
    final locked = state == StickyState.locked;
    return _hit(
      label: label,
      toggled: state != StickyState.off,
      width: fixed ? _fixedWidth : null,
      onTap: () {
        Tactile.chose();
        onTap();
      },
      fill: switch (state) {
        StickyState.off => t.key,
        StickyState.once => t.keyHi,
        StickyState.locked => t.text,
      },
      child: Text(
        label,
        style: t.mono.copyWith(
          fontSize: 13,
          color: locked ? t.bg : (state == StickyState.once ? t.text : t.dim),
        ),
      ),
    );
  }
}
