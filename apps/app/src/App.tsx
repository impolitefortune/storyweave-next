import { useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { AnalyticsPage } from './features/analytics/AnalyticsPage';
import { CharactersPage } from './features/characters/CharactersPage';
import { ChatPage } from './features/chat/ChatPage';
import { MemoryPage } from './features/memory/MemoryPage';
import { isOnboardingDismissed } from './features/onboarding/onboardingState';
import { OnboardingWizard } from './features/onboarding/OnboardingWizard';
import { PresetsPage } from './features/presets/PresetsPage';
import { AttributesSubPage } from './features/rules/AttributesSubPage';
import { CyclesSubPage } from './features/rules/CyclesSubPage';
import { EquipmentsSubPage } from './features/rules/EquipmentsSubPage';
import { FormulasSubPage } from './features/rules/FormulasSubPage';
import { RacesSubPage } from './features/rules/RacesSubPage';
import { RulesLayoutPage } from './features/rules/RulesLayoutPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { StudioPage } from './features/studio/StudioPage';
import { TemplatesPage } from './features/templates/TemplatesPage';
import { ToolsPage } from './features/tools/ToolsPage';
import { WorldbookPage } from './features/worldbook/WorldbookPage';
import { ModulePlaceholderPage } from './pages/ModulePlaceholderPage';
import { NAV_ITEMS } from './routes/navigation';
import { getAppRuntime } from './services/runtime';
import { useAppDataStore } from './stores/appDataStore';
import { useChatStore } from './stores/chatStore';
import { useNarrativeAssetStore } from './stores/narrativeAssetStore';
import { useThemeStore } from './stores/themeStore';

const IMPLEMENTED_PATHS = new Set([
  '/',
  '/characters',
  '/memory',
  '/tools',
  '/rules',
  '/templates',
  '/studio',
  '/worldbook',
  '/presets',
  '/analytics',
  '/settings',
]);

export function App() {
  const syncDocument = useThemeStore((s) => s.syncDocument);
  const { hydrated, providers, sessions, hydrate } = useAppDataStore();
  const hydrateAssets = useNarrativeAssetStore((s) => s.hydrateAssets);
  const loadSession = useChatStore((s) => s.loadSession);
  const [onboardingOpen, setOnboardingOpen] = useState(false);

  useEffect(() => {
    syncDocument();
    void hydrate();
    void hydrateAssets();
    const runner = getAppRuntime().memoryRunner;
    if (!runner) return;
    return runner.subscribe((_sid, status) => {
      if (status.state === 'idle' && status.lastCompletedAt !== null) {
        void hydrateAssets();
        void hydrate();
      }
    });
  }, [syncDocument, hydrate, hydrateAssets]);

  useEffect(() => {
    if (!hydrated) return;
    if (!isOnboardingDismissed() && providers.length === 0 && sessions.length === 0) {
      setOnboardingOpen(true);
    }
  }, [hydrated, providers.length, sessions.length]);

  return (
    <HashRouter>
      <AppShell>
        <Routes>
          <Route path="/" element={<ChatPage onOpenOnboarding={() => setOnboardingOpen(true)} />} />
          <Route path="/characters" element={<CharactersPage />} />
          <Route path="/memory" element={<MemoryPage />} />
          <Route path="/tools" element={<ToolsPage />} />
          <Route path="/rules" element={<RulesLayoutPage />}>
            <Route index element={<Navigate to="attributes" replace />} />
            <Route path="attributes" element={<AttributesSubPage />} />
            <Route path="races" element={<RacesSubPage />} />
            <Route path="formulas" element={<FormulasSubPage />} />
            <Route path="cycles" element={<CyclesSubPage />} />
            <Route path="equipments" element={<EquipmentsSubPage />} />
          </Route>
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/studio" element={<StudioPage />} />
          <Route path="/worldbook" element={<WorldbookPage />} />
          <Route path="/presets" element={<PresetsPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route
            path="/settings"
            element={<SettingsPage onOpenOnboarding={() => setOnboardingOpen(true)} />}
          />
          {NAV_ITEMS.filter((item) => !IMPLEMENTED_PATHS.has(item.path)).map((item) => (
            <Route
              key={item.path}
              path={item.path}
              element={<ModulePlaceholderPage item={item} />}
            />
          ))}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>

      <OnboardingWizard
        open={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        onSessionReady={(sessionId) => {
          void loadSession(sessionId);
        }}
      />
    </HashRouter>
  );
}
