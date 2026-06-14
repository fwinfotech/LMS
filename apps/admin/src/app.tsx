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
import { MeetingDefaultsPage } from './pages/settings/meeting-defaults';
import { RetentionPage } from './pages/settings/retention';
import { LegalHoldsPage } from './pages/settings/legal-holds';
import { DiagnosticsPage } from './pages/diagnostics';
import { CompliancePage } from './pages/compliance';
import { BillingPage } from './pages/billing';
import { BrandingPage } from './pages/branding';
import { NotificationTemplatesPage } from './pages/notifications/notification-templates';
import { NotificationLeadTimesPage } from './pages/notifications/notification-lead-times';
import { NotificationLogPage } from './pages/notifications/notification-log';
import { AnalyticsUsagePage } from './pages/analytics/usage';
import { AnalyticsPractitionerPage } from './pages/analytics/practitioner';
import { AnalyticsRevenuePage } from './pages/analytics/revenue';
import { AnalyticsVerticalPage } from './pages/analytics/vertical';
import { AnalyticsComplianceSummaryPage } from './pages/analytics/compliance-summary';
import { CredentialsPage } from './pages/integrations/credentials';
import { WebhooksPage } from './pages/integrations/webhooks';
import { CalendarPage } from './pages/integrations/calendar';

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
          <Route path="/settings/meeting-defaults" element={<MeetingDefaultsPage />} />
          <Route path="/settings/retention" element={<RetentionPage />} />
          <Route path="/settings/legal-holds" element={<LegalHoldsPage />} />
          <Route path="/diagnostics" element={<DiagnosticsPage />} />
          <Route path="/compliance" element={<CompliancePage />} />
          <Route path="/billing" element={<BillingPage />} />
          <Route path="/branding" element={<BrandingPage />} />
          <Route
            path="/notifications/templates"
            element={<NotificationTemplatesPage />}
          />
          <Route
            path="/notifications/lead-times"
            element={<NotificationLeadTimesPage />}
          />
          <Route path="/notifications/log" element={<NotificationLogPage />} />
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
          <Route path="/analytics/usage" element={<AnalyticsUsagePage />} />
          <Route path="/analytics/practitioner" element={<AnalyticsPractitionerPage />} />
          <Route path="/analytics/revenue" element={<AnalyticsRevenuePage />} />
          <Route path="/analytics/vertical" element={<AnalyticsVerticalPage />} />
          <Route
            path="/analytics/compliance-summary"
            element={<AnalyticsComplianceSummaryPage />}
          />
          <Route path="/integrations/credentials" element={<CredentialsPage />} />
          <Route path="/integrations/webhooks" element={<WebhooksPage />} />
          <Route path="/integrations/calendar" element={<CalendarPage />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
