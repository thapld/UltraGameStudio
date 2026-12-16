import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Surface = 'chat' | 'message-platforms' | 'scheduled-tasks' | 'artifacts' | 'tami-reskin';
export type QuickSettingsTab = 'tami' | 'imageGeneration' | 'visionModel';

interface MainSurfaceContextValue {
  surface: Surface;
  setSurface: (surface: Surface) => void;
  pendingSettingsTab: QuickSettingsTab | null;
  openSettings: (tab?: QuickSettingsTab) => void;
  clearPendingSettingsTab: () => void;
  settingsVersion: number;
  notifySettingsClosed: () => void;
}

const MainSurfaceContext = createContext<MainSurfaceContextValue>({
  surface: 'chat',
  setSurface: () => {},
  pendingSettingsTab: null,
  openSettings: () => {},
  clearPendingSettingsTab: () => {},
  settingsVersion: 0,
  notifySettingsClosed: () => {},
});
export const useMainSurface = () => useContext(MainSurfaceContext);

export function MainSurfaceProvider({ children, sessionKey = '' }: { children: ReactNode; sessionKey?: string }) {
  const [surface, setSurface] = useState<Surface>('chat');
  const [pendingSettingsTab, setPendingSettingsTab] = useState<QuickSettingsTab | null>(null);
  const [settingsVersion, setSettingsVersion] = useState(0);

  useEffect(() => { setSurface('chat'); }, [sessionKey]);

  const openSettings = useCallback((tab: QuickSettingsTab = 'tami') => {
    setPendingSettingsTab(tab);
  }, []);
  const clearPendingSettingsTab = useCallback(() => {
    setPendingSettingsTab(null);
  }, []);
  const notifySettingsClosed = useCallback(() => {
    setSettingsVersion((v) => v + 1);
  }, []);

  const value = useMemo(
    () => ({
      surface,
      setSurface,
      pendingSettingsTab,
      openSettings,
      clearPendingSettingsTab,
      settingsVersion,
      notifySettingsClosed,
    }),
    [surface, pendingSettingsTab, openSettings, clearPendingSettingsTab, settingsVersion, notifySettingsClosed],
  );
  return <MainSurfaceContext.Provider value={value}>{children}</MainSurfaceContext.Provider>;
}

