import 'package:flutter/painting.dart';
import 'package:re_highlight/languages/bash.dart';
import 'package:re_highlight/languages/css.dart';
import 'package:re_highlight/languages/dart.dart';
import 'package:re_highlight/languages/diff.dart';
import 'package:re_highlight/languages/go.dart';
import 'package:re_highlight/languages/javascript.dart';
import 'package:re_highlight/languages/json.dart';
import 'package:re_highlight/languages/kotlin.dart';
import 'package:re_highlight/languages/python.dart';
import 'package:re_highlight/languages/rust.dart';
import 'package:re_highlight/languages/sql.dart';
import 'package:re_highlight/languages/swift.dart';
import 'package:re_highlight/languages/typescript.dart';
import 'package:re_highlight/languages/xml.dart';
import 'package:re_highlight/languages/yaml.dart';
import 'package:re_highlight/re_highlight.dart';

/// The languages an agent writes on this project, registered once; anything else stays plain.
final Highlight _engine = Highlight()
  ..registerLanguages({
    'bash': langBash,
    'css': langCss,
    'dart': langDart,
    'diff': langDiff,
    'go': langGo,
    'javascript': langJavascript,
    'json': langJson,
    'kotlin': langKotlin,
    'python': langPython,
    'rust': langRust,
    'sql': langSql,
    'swift': langSwift,
    'typescript': langTypescript,
    'xml': langXml,
    'yaml': langYaml,
  });

const Map<String, String> _aliases = {
  'sh': 'bash', 'shell': 'bash', 'zsh': 'bash', 'console': 'bash',
  'js': 'javascript', 'jsx': 'javascript', 'mjs': 'javascript',
  'ts': 'typescript', 'tsx': 'typescript',
  'py': 'python', 'rs': 'rust', 'golang': 'go', 'kt': 'kotlin',
  'yml': 'yaml', 'html': 'xml', 'patch': 'diff',
};

/// The registered name for a fence's info string, or null when it is not one we colour.
String? highlightLanguage(String info) {
  final name = info.trim().toLowerCase().split(RegExp(r'\s')).first;
  final resolved = _aliases[name] ?? name;
  return _engine.getLanguage(resolved) == null ? null : resolved;
}

/// [code] as coloured spans, or null when the language is unknown or the code will not parse.
TextSpan? highlightCode(String code, String info, TextStyle base, Map<String, TextStyle> theme) {
  final language = highlightLanguage(info);
  if (language == null) return null;
  try {
    final renderer = TextSpanRenderer(base, theme);
    _engine.highlight(code: code, language: language).render(renderer);
    return renderer.span;
  } on Object {
    return null;
  }
}
