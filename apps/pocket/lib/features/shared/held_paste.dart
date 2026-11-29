import 'package:flutter/material.dart';

import '../../app/theme/theme.dart';
import 'draft_editor.dart';
import 'tactile.dart';

/// Above how many lines an arriving block stops being a draft and becomes a held paste.
/// Twelve, well past [kComposerMaxLines], so typed or dictated paragraphs are never taken.
const int kPasteHeldAt = 12;

/// What was inserted to turn [before] into [after], or null if this was not an insertion.
/// Compares the two ends and returns the middle. A whole-field replacement returns the new
/// text (pasting into an empty composer is still a paste); a deletion or two-ended rewrite
/// is not something arriving from outside.
String? insertedBlock(String before, String after) {
  if (after.length <= before.length) return null;

  var head = 0;
  while (head < before.length && before[head] == after[head]) {
    head++;
  }
  var tail = 0;
  while (tail < before.length - head &&
      before[before.length - 1 - tail] == after[after.length - 1 - tail]) {
    tail++;
  }
  return after.substring(head, after.length - tail);
}

/// Whether an arriving block is big enough to be held rather than typed into.
bool worthHolding(String? inserted) =>
    inserted != null && draftLines(inserted) > kPasteHeldAt;

/// The message a held [block] and a typed [text] make together.
///
/// The block leads: the sentence is written *about* something the agent has not read yet,
/// so it arrives after the thing it is about.
String withHeld(String? block, String text) => switch ((block, text)) {
      (null, final t) => t,
      (final b?, '') => b,
      (final b?, final t) => '$b\n\n$t',
    };

/// Watches a field for a block too big to have been typed, and takes it back out.
/// Reads the change, not the contents: a long typed draft never triggers it, while a clipboard
/// bar, selection toolbar or share target all arrive as one large edit.
class PasteCatch {
  PasteCatch(this.field) : _was = field.text;

  final TextEditingController field;

  /// What the field said at the previous notification.
  String _was;

  /// True while this object is rewriting the field, so taking a paste out is not then
  /// read as another paste going in. The composer checks it before asking anything.
  bool get quiet => _quiet;
  bool _quiet = false;

  /// The block taken out of the field, kept until it is sent or dropped.
  String? get held => _held;
  String? _held;

  /// Takes anything that just arrived too big to have been typed, and answers whether
  /// [held] changed — the composer has nothing else to decide, so a bool is the whole
  /// report.
  bool take() {
    final now = field.text;
    final arrived = insertedBlock(_was, now);
    _was = now;
    if (!worthHolding(arrived)) return false;
    // Appended rather than replacing: two logs pasted in a row are two things the
    // operator meant to send, and dropping the first silently is the worse surprise.
    _held = _held == null ? arrived : '${_held!}\n\n$arrived';
    write(now.replaceFirst(arrived!, ''));
    return true;
  }

  /// Puts a block back, or clears it. Used on both sides of a dispatch: emptied when the
  /// words leave, restored whole when nothing took them.
  void hold(String? block) => _held = block;

  /// Replaces the field's contents, caret at the end, without that counting as a paste.
  void write(String text) {
    _quiet = true;
    field.value = TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
    _was = text;
    _quiet = false;
  }
}

/// A pasted block, held above the field until sent. Same grammar as `QuoteStrip` (rule, words,
/// one `✕`). A quote is a pointer so it shows the sentence; a paste is a payload so it shows
/// the line count and two lines in the typeface they arrived in.
class HeldPaste extends StatelessWidget {
  const HeldPaste({required this.text, required this.onDrop, super.key});

  final String text;

  /// Removes it. Never disabled, for the same reason the quote's `✕` never is: something
  /// you can attach and not detach is a trap.
  final VoidCallback onDrop;

  /// The first two lines, which is as much as a phone composer can spare.
  String get _preview => firstLines(text, 2);

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Padding(
      // No horizontal inset of its own: the composer's box supplies it, so the rule
      // starts exactly where the first character of the draft below does. It used to
      // carry 11/5 to compensate for a pill whose padding changed with its leading
      // control — that pill is gone (2026-09-17).
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 2,
            height: 40,
            margin: const EdgeInsets.only(top: 2),
            decoration: BoxDecoration(
              color: t.lineStrong,
              borderRadius: BorderRadius.circular(1),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  'Teks tertempel · ${draftLines(text)} baris',
                  style: t.ui.copyWith(fontSize: 12, color: t.muted),
                ),
                const SizedBox(height: 3),
                Text(
                  _preview,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  // Mono, because whatever this is, it was not prose when it arrived.
                  style: t.mono.copyWith(fontSize: 10.5, height: 1.5, color: t.faint),
                ),
              ],
            ),
          ),
          Semantics(
            button: true,
            label: 'Drop paste',
            child: InkWell(
              onTap: () {
                Tactile.chose();
                onDrop();
              },
              borderRadius: context.shape.radius(ShapeRole.thumb),
              child: SizedBox(
                width: kMinHitTarget,
                height: kMinHitTarget,
                child: Center(
                  child: Text('✕',
                      style: t.ui.copyWith(fontSize: 13, height: 1, color: t.muted)),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// The first [n] lines of [text], joined back together.
String firstLines(String text, int n) {
  final lines = text.split('\n');
  return lines.length <= n ? text : lines.take(n).join('\n');
}
