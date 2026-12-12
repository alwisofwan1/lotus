import 'package:flutter/material.dart';

import '../../../app/theme/theme.dart';

/// The six steps of the type scale (DESIGN.md §3), as the SSH screens use them.
extension SshType on AppTokens {
  TextStyle get display =>
      ui.copyWith(fontSize: 28, height: 34 / 28, fontWeight: FontWeight.w600, letterSpacing: -0.5, color: text);
  TextStyle get title => ui.copyWith(fontSize: 17, height: 24 / 17, fontWeight: FontWeight.w600, color: text);
  TextStyle get prose => ui.copyWith(fontSize: 16, height: 24 / 16, color: dim);
  TextStyle get label => ui.copyWith(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w500, color: text);
  TextStyle get meta => ui.copyWith(fontSize: 13, height: 18 / 13, color: muted);
  TextStyle get code => mono.copyWith(fontSize: 13.5, height: 20 / 13.5, color: text);
}
