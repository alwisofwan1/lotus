import 'package:flutter/widgets.dart';

/// Which face a reply is read in. Each maps to a [TypeRole]-backed family in the palette.
enum ReadingFont { sans, mono }

/// How the operator likes to read a reply: face and size. A Settings page writes it
/// through [ReadingScope]; nothing below the scope hardcodes a reading size.
@immutable
class Reading {
  const Reading({this.font = ReadingFont.sans, this.scale = 1.0})
      : assert(scale >= minScale && scale <= maxScale);

  static const Reading standard = Reading();
  static const double minScale = 0.85;
  static const double maxScale = 1.3;

  final ReadingFont font;

  /// Multiplies every reading size; 1.0 is the designed size.
  final double scale;

  Reading copyWith({ReadingFont? font, double? scale}) =>
      Reading(font: font ?? this.font, scale: (scale ?? this.scale).clamp(minScale, maxScale));

  @override
  bool operator ==(Object other) => other is Reading && other.font == font && other.scale == scale;

  @override
  int get hashCode => Object.hash(font, scale);
}

/// Hands a [Reading] to everything below it. Absent means [Reading.standard].
class ReadingScope extends InheritedWidget {
  const ReadingScope({required this.reading, required super.child, super.key});

  final Reading reading;

  static Reading of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<ReadingScope>()?.reading ?? Reading.standard;

  @override
  bool updateShouldNotify(ReadingScope oldWidget) => oldWidget.reading != reading;
}
