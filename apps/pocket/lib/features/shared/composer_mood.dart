/// What the composer says when it is empty, which depends on what it is talking into.
///
/// Split out of `composer.dart` when that file crossed this repo's 300-line rule, and the
/// cut is where it is because these two answer *what the field says* while everything
/// left behind answers how the strip is built and what pressing send does.
enum ComposerMood {
  /// The agent is working. `Reply to Atlas`.
  working,

  /// The agent is asking permission. The ellipsis matters — see [placeholderFor].
  asking,
}

/// The placeholder for a mood, naming the agent. `asking` starts with an ellipsis so it reads
/// as a third option ("don't do that, do this") next to the two buttons.
String placeholderFor(ComposerMood mood, String agent) => switch (mood) {
      ComposerMood.working => 'Reply to $agent',
      ComposerMood.asking => '…or tell $agent what to do instead',
    };

