import 'project_presentation.dart';

/// Filters the index by what the operator typed.
/// A function so its decisions (what matches, empty query, order unchanged) are testable without
/// a screen. Matches name, machine and path (path tells same-named projects apart). Substring,
/// not subsequence, so every visible row is explainable.
List<ProjectPresentation> matchProjects(
  List<ProjectPresentation> rows,
  String query,
) {
  final needle = query.trim().toLowerCase();
  // Query kosong adalah seluruh daftar, bukan daftar kosong — dan daftar yang sama
  // persis, bukan salinannya, supaya `identical` tetap benar bagi pemanggil yang
  // membandingkan.
  if (needle.isEmpty) return rows;

  return rows
      .where(
        (r) =>
            r.label.toLowerCase().contains(needle) ||
            r.host.toLowerCase().contains(needle) ||
            r.path.toLowerCase().contains(needle),
      )
      .toList(growable: false);
}
