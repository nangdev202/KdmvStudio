import 'package:material_ui/material_ui.dart';

import 'screens/home_screen.dart';
import 'storage.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Storage.init();
  runApp(
    MaterialApp(
      title: 'KdmvCut',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        brightness: Brightness.dark,
        colorSchemeSeed: const Color(0xFF00BFA5),
        scaffoldBackgroundColor: const Color(0xFF101012),
      ),
      home: const HomeScreen(),
    ),
  );
}
