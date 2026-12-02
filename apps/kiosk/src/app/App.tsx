import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { CameraProvider } from "../features/camera/useCamera";
import { MembersProvider } from "../features/members/MembersProvider";
import { SettingsPage } from "../features/settings/SettingsPage";
import { SettingsProvider } from "../features/settings/SettingsProvider";
import { SoundBridge } from "../features/sound/SoundBridge";
import { VisionProvider } from "../features/vision/VisionProvider";
import { KioskPage } from "../pages/KioskPage";
import { RegisterPage } from "../pages/RegisterPage";
import { ServerEventsProvider } from "../shared/serverEvents";
import { CyanoFilter, ThemeVars } from "../shared/theme/Theme";
import { VersionWatcher } from "../shared/VersionWatcher";

export function App() {
  return (
    <ServerEventsProvider>
      <VersionWatcher />
      <SettingsProvider>
        <MembersProvider>
          <VisionProvider>
            <CameraProvider>
              <ThemeVars />
              <CyanoFilter />
              <SoundBridge />
              <BrowserRouter>
                <Routes>
                  <Route path="/kiosk" element={<KioskPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="*" element={<Navigate to="/kiosk" replace />} />
                </Routes>
              </BrowserRouter>
            </CameraProvider>
          </VisionProvider>
        </MembersProvider>
      </SettingsProvider>
    </ServerEventsProvider>
  );
}
