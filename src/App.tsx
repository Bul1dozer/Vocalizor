import { lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { startSyncEngine } from './lib/offlineSync';
import { isSupabaseConfigured } from './lib/supabase';
import { useAuth } from './hooks/useAuth';
import AppLayout from './components/layout/AppLayout';
import ConfigError from './components/ConfigError';
import AuthPage from './components/auth/AuthPage';
import SetNewPassword from './components/auth/SetNewPassword';
import { useAuthFlow } from './store/authFlow';
import ProfilePage from './components/profile/ProfilePage';
import { Screen } from './components/RouteBoundary';

// Each screen is its own chunk, so the first load ships only the shell and the screen being opened.
const PitchMonitor = lazy(() => import('./components/pitch/PitchMonitor'));
const CalibrationWizard = lazy(() => import('./components/calibration/CalibrationWizard'));
const VocalTraining = lazy(() => import('./components/training/VocalTraining'));
const ChoirMode = lazy(() => import('./components/choir/ChoirMode'));
const JoinChoir = lazy(() => import('./components/choir/JoinChoir'));
const AnalyticsDashboard = lazy(() => import('./components/analytics/AnalyticsDashboard'));

function App() {
  const { isAuthenticated } = useAuth();
  const recovery = useAuthFlow((s) => s.recovery);
  useEffect(() => (isSupabaseConfigured ? startSyncEngine() : undefined), []);

  if (!isSupabaseConfigured) return <ConfigError />;
  if (!isAuthenticated) return <AuthPage />;
  if (recovery) return <SetNewPassword />;

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<Screen><PitchMonitor /></Screen>} />
          <Route path="calibrate" element={<Screen><CalibrationWizard /></Screen>} />
          <Route path="training" element={<Screen><VocalTraining /></Screen>} />
          <Route path="choir" element={<Screen><ChoirMode /></Screen>} />
          <Route path="choir/join" element={<Screen><JoinChoir /></Screen>} />
          <Route path="analytics" element={<Screen><AnalyticsDashboard /></Screen>} />
          <Route path="profile" element={<Screen><ProfilePage /></Screen>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
