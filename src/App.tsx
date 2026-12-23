import { useEffect } from 'react';
import { Editor } from './components/Editor';
import { HomePage } from './pages/HomePage';
import { SettingsPage } from './pages/SettingsPage';
import { HelpPage } from './pages/HelpPage';
import { useEditorStore } from './store/editorStore';
import { startAutosave } from './store/useProjectStore';
import { TemplatesPage } from './pages/TemplatesPage';
import { SetupScreen } from './components/SetupScreen';
import { ToolsPage } from './pages/ToolsPage';

const pages = { tools: ToolsPage, templates: TemplatesPage, home: HomePage, editor: Editor, settings: SettingsPage, help: HelpPage };

export function App() {
  const page = useEditorStore(s => s.page);
  useEffect(() => startAutosave(), []);
  const Current = pages[page];
  return <SetupScreen><Current /></SetupScreen>;
}
