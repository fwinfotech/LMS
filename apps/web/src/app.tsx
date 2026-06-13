import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router';
import './i18n';
import { HomePage } from './pages/home';
import { SignupPage } from './pages/auth/signup';
import { SignInPage } from './pages/auth/signin';
import { VerifyEmailPage } from './pages/auth/verify-email';
import { MfaChallengePage } from './pages/auth/mfa-challenge';
import { ForgotPasswordPage } from './pages/auth/forgot-password';
import { ResetPasswordPage } from './pages/auth/reset-password';
import { OrgCreatePage } from './pages/org/create';
import { InviteAcceptPage } from './pages/invite/accept';
import { JoinPage } from './pages/join';
import { WaitingPage } from './pages/lobby/waiting';
import { LobbyHostConsolePage } from './pages/lobby/host-console';
import { SessionPrejoinPage } from './pages/session/prejoin';
import { SessionRoomPage } from './pages/session/room';
import { MeetingsListPage } from './pages/meetings';
import { MeetingCreatePage } from './pages/meetings/create';
import { MeetingDetailPage } from './pages/meetings/detail';
import { ProfilePage } from './pages/account/profile';
import { PasswordPage } from './pages/account/password';
import { SessionsPage } from './pages/account/sessions';
import { MfaPage } from './pages/account/mfa';
import { PrivacyPage } from './pages/account/privacy';
import { MyAttendancePage } from './pages/attendance/me';
import { CertificateVerifyPage } from './pages/attendance/verify';
import { BillingPage } from './pages/billing';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/auth/signup" element={<SignupPage />} />
          <Route path="/auth/signin" element={<SignInPage />} />
          <Route path="/auth/verify-email" element={<VerifyEmailPage />} />
          <Route path="/auth/mfa-challenge" element={<MfaChallengePage />} />
          <Route
            path="/auth/forgot-password"
            element={<ForgotPasswordPage />}
          />
          <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
          <Route path="/org/create" element={<OrgCreatePage />} />
          <Route path="/invite/accept" element={<InviteAcceptPage />} />
          <Route path="/join/:joinToken" element={<JoinPage />} />
          <Route path="/lobby/waiting" element={<WaitingPage />} />
          <Route
            path="/meetings/:meetingId/lobby"
            element={<LobbyHostConsolePage />}
          />
          <Route
            path="/session/:meetingId/prejoin"
            element={<SessionPrejoinPage />}
          />
          <Route path="/session/:meetingId" element={<SessionRoomPage />} />
          <Route path="/meetings" element={<MeetingsListPage />} />
          <Route path="/meetings/create" element={<MeetingCreatePage />} />
          <Route path="/meetings/:meetingId" element={<MeetingDetailPage />} />
          <Route path="/account/profile" element={<ProfilePage />} />
          <Route path="/account/password" element={<PasswordPage />} />
          <Route path="/account/sessions" element={<SessionsPage />} />
          <Route path="/account/mfa" element={<MfaPage />} />
          <Route path="/account/privacy" element={<PrivacyPage />} />
          <Route
            path="/sessions/:mediaSessionId/attendance/me"
            element={<MyAttendancePage />}
          />
          <Route path="/verify/certificates/:token" element={<CertificateVerifyPage />} />
          <Route path="/billing" element={<BillingPage />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
