import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { SettingsPage } from "../features/settings/SettingsPage";
import { SettingsProvider } from "../features/settings/SettingsProvider";
import { KioskPage } from "../pages/KioskPage";
import { ServerEventsProvider } from "../shared/serverEvents";
import { CyanoFilter, ThemeVars } from "../shared/theme/Theme";

export function App() {
  return (
    <ServerEventsProvider>
      <SettingsProvider>
        <ThemeVars />
        <CyanoFilter />
        <BrowserRouter>
          <Routes>
            <Route path="/kiosk" element={<KioskPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/kiosk" replace />} />
          </Routes>
        </BrowserRouter>
      </SettingsProvider>
    </ServerEventsProvider>
  );
}
