import 'conversation.dart';

/// One answer a permission prompt is offering, read from the terminal.
class PromptOption {
  const PromptOption({required this.key, required this.label, required this.selected});

  /// The digit **as printed** next to the label. Never derived from position: a
  /// prompt whose first option scrolled away starts at `2`, and "the first button"
  /// sending `1` would answer a different question than the one shown.
  final String key;

  /// The option's own words. Rendered verbatim — the mockup for this screen once
  /// invented a label ("No, and tell Claude what to do differently") that the real
  /// prompt does not use, which is why nothing here is paraphrased.
  final String label;

  /// Where the prompt's cursor rests right now.
  final bool selected;

  factory PromptOption.fromJson(Map<String, Object?> json) => PromptOption(
        key: json['key']! as String,
        label: json['label']! as String,
        selected: json['selected']! as bool,
      );
}

class PermissionPrompt {
  const PermissionPrompt({required this.question, required this.options, this.ask});

  final String question;
  final List<PromptOption> options;

  /// `question` when the agent is asking the operator to **choose**, rather than for leave to
  /// act. Absent means a permission — which is what this app read everything as before the
  /// field existed, and the safe way round: a question drawn as a permission is mislabelled,
  /// where a permission drawn as a question is a destructive action wearing a softer word.
  final String? ask;

  bool get isQuestion => ask == 'question';

  factory PermissionPrompt.fromJson(Map<String, Object?> json) => PermissionPrompt(
        question: json['question']! as String,
        ask: json['ask'] as String?,
        options: (json['options']! as List<Object?>)
            .map((e) => PromptOption.fromJson(e! as Map<String, Object?>))
            .toList(growable: false),
      );
}

/// Both the waiting hook and parsed terminal options must agree before offering buttons.
class PermissionResolution {
  const PermissionResolution({required this.allowed, required this.device, required this.at});

  final bool allowed;
  final String device;
  final DateTime at;

  static PermissionResolution? fromJson(Object? json) {
    if (json is! Map<String, Object?>) return null;
    final decision = json['decision'];
    final device = json['device'];
    final at = json['at'];
    if ((decision != 'allowed' && decision != 'denied') || device is! String || at is! int) return null;
    return PermissionResolution(
      allowed: decision == 'allowed',
      device: device,
      at: DateTime.fromMillisecondsSinceEpoch(at),
    );
  }
}

class PermissionSnapshot {
  const PermissionSnapshot({
    required this.paneId,
    required this.awaiting,
    required this.hostSupports,
    this.prompt,
    this.resolution,
    this.question,
    this.readback,
    this.tail,
  });

  final String paneId;

  /// The hook's verdict. `true` with a null [prompt] means "waiting, but the
  /// options could not be read" — render a pointer to the raw terminal, not an
  /// empty state and not a guessed pair of buttons.
  final bool awaiting;

  /// False when this host cannot tell whether a cell is waiting at all (a VPS).
  /// `awaiting: false` then means *not knowable*, not *not waiting*.
  final bool hostSupports;

  final PermissionPrompt? prompt;
  final PermissionResolution? resolution;

  /// What the agent is asking, whole — every option with its own sentence and, where the cell
  /// can be answered from here, its printed digit. Absent on a permission, and on a host too
  /// old to send it; [prompt] then carries the labels alone, as it always did.
  final List<UserQuestion>? question;

  /// The prompt as one spoken sentence, built from its own words. Absent whenever
  /// [prompt] is, so there is never a sentence about the absence of a question.
  /// Spoken with the device's TTS — no API key involved (ADR-11).
  final String? readback;

  /// For reading only: answer buttons require parsed digits (ADR-8).
  final String? tail;

  /// The only condition under which native answer buttons may appear.
  bool get answerable => awaiting && prompt != null && hostSupports;

  factory PermissionSnapshot.fromJson(Map<String, Object?> json) {
    final rawPrompt = json['prompt'] as Map<String, Object?>?;
    return PermissionSnapshot(
      paneId: json['paneId']! as String,
      awaiting: json['awaiting']! as bool,
      hostSupports: json['hostSupports'] as bool? ?? true,
      resolution: PermissionResolution.fromJson(json['resolution']),
      prompt: rawPrompt == null ? null : PermissionPrompt.fromJson(rawPrompt),
      question: (json['question'] as List<Object?>?)
          ?.map((e) => UserQuestion.fromJson(e! as Map<String, Object?>))
          .toList(growable: false),
      readback: json['readback'] as String?,
      tail: json['tail'] as String?,
    );
  }
}
