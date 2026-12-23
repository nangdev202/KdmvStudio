import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';

import 'models.dart';

class Storage {
  static late final Directory _root;

  static Future<void> init() async {
    _root = await getApplicationDocumentsDirectory();
    await Directory('${_root.path}/media').create(recursive: true);
    await Directory('${_root.path}/projects').create(recursive: true);
  }

  static String mediaPath(String file) => '${_root.path}/media/$file';

  /// Copies a picked file into the app so the project keeps working later.
  static Future<String> importMedia(String path) async {
    final dot = path.lastIndexOf('.');
    final ext = dot > path.lastIndexOf('/') ? path.substring(dot) : '';
    final name = '${newId()}$ext';
    await File(path).copy(mediaPath(name));
    return name;
  }

  static File _projectFile(String id) =>
      File('${_root.path}/projects/$id.json');

  static Future<void> save(Project p) async {
    // Write then rename, so a crash never leaves half a project file.
    final tmp = File('${_projectFile(p.id).path}.tmp');
    await tmp.writeAsString(jsonEncode(p.toJson()), flush: true);
    await tmp.rename(_projectFile(p.id).path);
  }

  static Future<List<Project>> loadAll() async {
    final files =
        Directory('${_root.path}/projects')
            .listSync()
            .whereType<File>()
            .where((f) => f.path.endsWith('.json'))
            .toList()
          ..sort(
            (a, b) => b.lastModifiedSync().compareTo(a.lastModifiedSync()),
          );
    final projects = <Project>[];
    for (final f in files) {
      try {
        projects.add(Project.fromJson(jsonDecode(await f.readAsString())));
      } catch (_) {
        // Skip an unreadable file rather than hide every other project.
      }
    }
    return projects;
  }

  /// Deletes a project and any media no other project uses.
  static Future<void> delete(Project p) async {
    await _projectFile(p.id).delete();
    final used = <String>{
      for (final other in await loadAll()) ...[
        ...other.clips.map((c) => c.file),
        ...other.audio.map((a) => a.file),
      ],
    };
    for (final file in {
      ...p.clips.map((c) => c.file),
      ...p.audio.map((a) => a.file),
    }) {
      final f = File(mediaPath(file));
      if (!used.contains(file) && await f.exists()) await f.delete();
    }
  }
}
