import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router';
import './i18n';
import { DashboardPage } from './pages/dashboard';
import { AdminSignInPage } from './pages/auth/signin';
import { InvitationsPage } from './pages/invitations';
import { MembersPage } from './pages/members';
import { MemberDetailPage } from './pages/members/member-detail';
import { AccessHistoryPage } from './pages/members/access-history';
import { SettingsPage } from './pages/settings';
import { AutoAdmitPage } from './pages/settings/auto-admit';
import { AuditPage } from './pages/audit';
import { AuditTimelinePage } from './pages/audit/timeline';
import { AuditEvidencePackPage } from './pages/audit/evidence-pack';
import { AdminMeetingsPage } from './pages/meetings';
import { DelegationsPage } from './pages/delegations';
import { AdminSessionsPage } from './pages/sessions';
import { AdminRecordingsPage } from './pages/recordings';
import { AdminFilesPage } from './pages/files';
import { TemplatesCatalogPage } from './pages/templates';
import { TemplateEditorPage } from './pages/templates/editor';
import { ConsentPoliciesPage } from './pages/consent';
import { ConsentPolicyEditorPage } from './pages/consent/editor';
import { ConsentAcceptancesPage } from './pages/consent/acceptances';
import { AttendanceReportPage } from './pages/attendance/report';
import { AttendanceCertificatesPage } from './pages/attendance/certificates';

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
          <Route path="/" element={<DashboardPage />} />
          <Route path="/auth/signin" element={<AdminSignInPage />} />
          <Route path="/invitations" element={<InvitationsPage />} />
          <Route path="/members" element={<MembersPage />} />
          <Route path="/members/:membershipId" element={<MemberDetailPage />} />
          <Route
            path="/members/:membershipId/history"
            element={<AccessHistoryPage />}
          />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/auto-admit" element={<AutoAdmitPage />} />
          <Route path="/audit" element={<AuditPage />} />
          <Route path="/audit/timeline" element={<AuditTimelinePage />} />
          <Route path="/audit/evidence-pack" element={<AuditEvidencePackPage />} />
          <Route path="/meetings" element={<AdminMeetingsPage />} />
          <Route path="/meetings/:meetingId/session" element={<AdminSessionsPage />} />
          <Route path="/recordings" element={<AdminRecordingsPage />} />
          <Route path="/files" element={<AdminFilesPage />} />
          <Route path="/templates" element={<TemplatesCatalogPage />} />
          <Route path="/templates/:id" element={<TemplateEditorPage />} />
          <Route path="/consent" element={<ConsentPoliciesPage />} />
          <Route path="/consent/new" element={<ConsentPolicyEditorPage />} />
          <Route path="/consent/:id" element={<ConsentPolicyEditorPage />} />
          <Route
            path="/consent/:id/acceptances"
            element={<ConsentAcceptancesPage />}
          />
          <Route path="/delegations" element={<DelegationsPage />} />
          <Route path="/attendance" element={<AttendanceReportPage />} />
          <Route path="/attendance/certificates" element={<AttendanceCertificatesPage />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
