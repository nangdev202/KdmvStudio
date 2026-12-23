import 'package:material_ui/material_ui.dart';

import '../models.dart';
import '../storage.dart';
import 'editor_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  List<Project> _projects = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final list = await Storage.loadAll();
    if (mounted) setState(() => _projects = list);
  }

  Future<void> _open(Project p) async {
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => EditorScreen(p)),
    );
    await _load();
  }

  Future<void> _create() async {
    final now = DateTime.now();
    final p = Project(
      id: newId(),
      name: 'Project ${now.day}/${now.month} ${_projects.length + 1}',
    );
    await Storage.save(p);
    await _open(p);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('KdmvCut')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _create,
        icon: const Icon(Icons.add),
        label: const Text('New project'),
      ),
      body: _projects.isEmpty
          ? const Center(child: Text('No projects yet'))
          : ListView(
              children: [
                for (final p in _projects)
                  ListTile(
                    leading: const Icon(Icons.movie_outlined),
                    title: Text(p.name),
                    subtitle: Text(
                      '${p.clips.length} clips · '
                      '${(p.durationMs / 1000).toStringAsFixed(1)}s',
                    ),
                    onTap: () => _open(p),
                    trailing: IconButton(
                      icon: const Icon(Icons.delete_outline),
                      onPressed: () async {
                        final yes = await showDialog<bool>(
                          context: context,
                          builder: (dialog) => AlertDialog(
                            title: Text('Delete ${p.name}?'),
                            actions: [
                              TextButton(
                                onPressed: () => Navigator.pop(dialog, false),
                                child: const Text('Cancel'),
                              ),
                              TextButton(
                                onPressed: () => Navigator.pop(dialog, true),
                                child: const Text('Delete'),
                              ),
                            ],
                          ),
                        );
                        if (yes == true) {
                          await Storage.delete(p);
                          await _load();
                        }
                      },
                    ),
                  ),
              ],
            ),
    );
  }
}
