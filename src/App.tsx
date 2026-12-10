import { useEffect, useState } from 'react';
import LoginPage from './pages/Login';
import ForgotPasswordPage from './pages/ForgotPassword';
import DashboardPage from './pages/Dashboard';
import AssetsPage from './pages/Assets';
import AssetDetailsPage from './pages/AssetDetails';
import AddNewAssetPage from './pages/AddNewAsset';
import AssetTransferPage from './pages/AssetTransfer';
import AssetMaintenancePage from './pages/AssetMaintenance';
import MaintenancePage from './pages/Maintenance';
import AdministrationPage from './pages/Administration';
import ConsumablesPage from './pages/Consumables';
import ConsumableDetailsPage from './pages/ConsumableDetails';
import AddConsumablePage from './pages/AddConsumable';
import RequestsPage from './pages/Requests';
import RequestDetailsPage from './pages/RequestDetails';
import AddExternalRequestPage from './pages/AddExternalRequest';
import GatePassPage from './pages/GatePass';
import GatePassDetailsPage from './pages/GatePassDetails';
import ReportsOverviewPage from './pages/ReportsOverview';
import AssetUtilizationPage from './pages/AssetUtilization';
import RequestsReportPage from './pages/RequestsReport';
import ReassignmentReportPage from './pages/ReassignmentReport';
import MaintenanceReportPage from './pages/MaintenanceReport';
import DisposalReportPage from './pages/DisposalReport';
import EmployeeDashboardPage from './pages/EmployeeDashboard';
import EmployeeCreateRequestPage from './pages/EmployeeCreateRequest';
import EmployeeMyRequestsPage from './pages/EmployeeMyRequests';
import EmployeeRequestDetailsPage from './pages/EmployeeRequestDetails';
import EmployeeMyAssignedAssetsPage from './pages/EmployeeMyAssignedAssets';
import { EmployeeMyConsumptionPage } from './pages/EmployeeMyConsumption';
import { HostDashboardPage } from './pages/HostDashboard';
import { HostGatePassesPage } from './pages/HostGatePasses';
import { HostMovementActivityPage } from './pages/HostMovementActivity';
import { GateVerificationPage } from './pages/GateVerification';
import { GuardDashboardPage } from './pages/GuardDashboard';
import { GuardGateVerificationPage } from './pages/GuardGateVerification';
import { GuardEntryExitLogsPage } from './pages/GuardEntryExitLogs';
import { GuardSecurityIncidentsPage } from './pages/GuardSecurityIncidents';
import { SuperAdminUserManagementPage } from './pages/SuperAdminUserManagement';
import { SuperAdminAuditLogsPage } from './pages/SuperAdminAuditLogs';
import { SuperAdminAuditDetailsPage } from './pages/SuperAdminAuditDetails';
import { SuperAdminSystemConfigPage } from './pages/SuperAdminSystemConfig';
import { SuperAdminPlatformAnalyticsPage } from './pages/SuperAdminPlatformAnalytics';
import { clearSession, getToken, getTokenExpiry, getUser, replaceUser } from './auth/session';
import { fetchCurrentUser } from './api/auth';
import { DashboardLayout } from './layouts/DashboardLayout';
import { AssetQrScanModal } from './components/AssetQrScanModal';


type Route =
  | 'login'
  | 'forgot-password'
  | 'dashboard'
  | 'movement'
  | 'create-request'
  | 'my-requests'
  | 'my-requests-details'
  | 'my-assigned-assets'
  | 'my-consumption'
  | 'assets'
  | 'asset-details'
  | 'asset-transfer'
  | 'asset-maintenance'
  | 'maintenance'
  | 'administration'
  | 'add-asset'
  | 'consumables'
  | 'consumable-details'
  | 'add-consumable'
  | 'requests'
  | 'request-details'
  | 'add-external-request'
  | 'gate-pass'
  | 'gate-pass-details'
  | 'gate-verification'
  | 'scan-qr'
  | 'entry-exit-logs'
  | 'security-incidents'
  | 'reports'
  | 'reports-utilization'
  | 'reports-requests'
  | 'reports-reassignment'
  | 'reports-maintenance'
  | 'reports-disposal'
  | 'superadmin-users'
  | 'superadmin-audit-logs'
  | 'superadmin-audit-details'
  | 'superadmin-config'
  | 'superadmin-analytics';

function currentRoute(): {
  name: Route;
  assetId?: string;
  consumableId?: string;
  requestId?: string;
  passId?: string;
  auditEventId?: string;
} {
  if (typeof window !== 'undefined') {
    const path = window.location.pathname;
    if (path === '/superadmin/users' || path === '/superadmin/users/') {
      return { name: 'superadmin-users' };
    }
    if (path === '/superadmin/audit-logs' || path === '/superadmin/audit-logs/') {
      return { name: 'superadmin-audit-logs' };
    }
    if (path.startsWith('/superadmin/audit-logs/')) {
      const rest = path.slice('/superadmin/audit-logs/'.length).replace(/\/$/, '');
      if (rest) {
        return { name: 'superadmin-audit-details', auditEventId: rest };
      }
      return { name: 'superadmin-audit-logs' };
    }
    if (path === '/superadmin/config' || path === '/superadmin/config/') {
      return { name: 'superadmin-config' };
    }
    if (path === '/superadmin/analytics' || path === '/superadmin/analytics/') {
      return { name: 'superadmin-analytics' };
    }
    if (path.startsWith('/forgot-password')) {
      return { name: 'forgot-password' };
    }
    if (path === '/create-request' || path === '/create-request/') {
      return { name: 'create-request' };
    }
    if (path.startsWith('/my-requests/')) {
      const rest = path.slice('/my-requests/'.length).replace(/^details\//, '').replace(/\/$/, '');
      if (rest) {
        return { name: 'my-requests-details', requestId: decodeURIComponent(rest) };
      }
      return { name: 'my-requests' };
    }
    if (path === '/my-requests' || path === '/my-requests/') {
      return { name: 'my-requests' };
    }
    if (path === '/my-assigned-assets' || path === '/my-assigned-assets/') {
      return { name: 'my-assigned-assets' };
    }
    if (path === '/my-consumption' || path === '/my-consumption/') {
      return { name: 'my-consumption' };
    }
    // Reports Routes
    if (path === '/reports/utilization' || path === '/reports/utilization/') {
      return { name: 'reports-utilization' };
    }
    if (path === '/reports/requests' || path === '/reports/requests/') {
      return { name: 'reports-requests' };
    }
    if (path === '/reports/reassignment' || path === '/reports/reassignment/') {
      return { name: 'reports-reassignment' };
    }
    if (path === '/reports/maintenance' || path === '/reports/maintenance/') {
      return { name: 'reports-maintenance' };
    }
    if (path === '/reports/disposal' || path === '/reports/disposal/') {
      return { name: 'reports-disposal' };
    }
    if (path === '/reports' || path === '/reports/') {
      return { name: 'reports' };
    }
    if (path === '/gate-verification' || path === '/gate-verification/') {
      return { name: 'gate-verification' };
    }
    if (path === '/scan-qr' || path === '/scan-qr/') {
      return { name: 'scan-qr' };
    }
    if (path === '/entry-exit-logs' || path === '/entry-exit-logs/' || path === '/logs' || path === '/logs/') {
      return { name: 'entry-exit-logs' };
    }
    if (path === '/security-incidents' || path === '/security-incidents/') {
      return { name: 'security-incidents' };
    }
    // Gate Pass Routes
    if (path.startsWith('/gate-pass/')) {
      const rest = path.slice('/gate-pass/'.length);
      if (rest.endsWith('/verification') || rest.endsWith('/verification/')) {
        const id = rest.replace(/\/verification\/?$/, '');
        return { name: 'gate-verification', passId: decodeURIComponent(id) };
      }
      return { name: 'gate-pass-details', passId: decodeURIComponent(rest) };
    }
    if (path === '/movement' || path === '/movement/' || path === '/movement-activity' || path === '/movement-activity/') {
      return { name: 'movement' };
    }
    if (path === '/maintenance' || path === '/maintenance/') {
      return { name: 'maintenance' };
    }
    if (path === '/administration' || path === '/administration/') {
      return { name: 'administration' };
    }
    if (path === '/gate-pass' || path === '/gate-pass/') {
      return { name: 'gate-pass' };
    }
    // Requests Routes
    if (
      path === '/requests/new' ||
      path === '/requests/new/' ||
      path === '/requests/new-external' ||
      path === '/requests/new-external/'
    ) {
      return { name: 'add-external-request' };
    }
    if (path.startsWith('/requests/')) {
      const rest = path.slice('/requests/'.length);
      return { name: 'request-details', requestId: decodeURIComponent(rest) };
    }
    if (path === '/requests' || path === '/requests/') {
      return { name: 'requests' };
    }
    // Consumables Routes
    if (
      path === '/consumables/new' ||
      path === '/consumables/new/' ||
      path === '/consumables/add' ||
      path === '/consumables/add/'
    ) {
      return { name: 'add-consumable' };
    }
    if (path.startsWith('/consumables/')) {
      const rest = path.slice('/consumables/'.length);
      return { name: 'consumable-details', consumableId: decodeURIComponent(rest) };
    }
    if (path === '/consumables' || path === '/consumables/') {
      return { name: 'consumables' };
    }
    // Assets Routes
    if (
      path === '/assets/new' ||
      path === '/assets/new/' ||
      path === '/assets/add' ||
      path === '/assets/add/'
    ) {
      return { name: 'add-asset' };
    }
    if (path.startsWith('/assets/')) {
      const rest = path.slice('/assets/'.length);
      if (rest.endsWith('/transfer') || rest.endsWith('/transfer/')) {
        const id = rest.replace(/\/transfer\/?$/, '');
        return { name: 'asset-transfer', assetId: decodeURIComponent(id) };
      }
      if (rest.endsWith('/maintenance') || rest.endsWith('/maintenance/')) {
        const id = rest.replace(/\/maintenance\/?$/, '');
        return { name: 'asset-maintenance', assetId: decodeURIComponent(id) };
      }
      return { name: 'asset-details', assetId: decodeURIComponent(rest) };
    }
    if (path.startsWith('/assets')) {
      return { name: 'assets' };
    }
    if (path.startsWith('/dashboard')) {
      return { name: 'dashboard' };
    }
    if (path === '/' || path.startsWith('/login')) {
      return { name: 'login' };
    }
  }
  return { name: 'dashboard' };
}

export default function App() {
  const [routeInfo, setRouteInfo] = useState<{
    name: Route;
    assetId?: string;
    consumableId?: string;
    requestId?: string;
    passId?: string;
    auditEventId?: string;
  }>(currentRoute());
  const [sessionChecked, setSessionChecked] = useState(false);

  useEffect(() => {
    const onPop = () => setRouteInfo(currentRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const route = routeInfo.name;

  useEffect(() => {
    if (
      route !== 'dashboard' &&
      route !== 'assets' &&
      route !== 'asset-details' &&
      route !== 'asset-transfer' &&
      route !== 'asset-maintenance' &&
      route !== 'maintenance' &&
      route !== 'administration' &&
      route !== 'add-asset' &&
      route !== 'consumables' &&
      route !== 'consumable-details' &&
      route !== 'add-consumable' &&
      route !== 'requests' &&
      route !== 'request-details' &&
      route !== 'add-external-request' &&
      route !== 'gate-pass' &&
      route !== 'gate-pass-details' &&
      route !== 'movement' &&
      route !== 'gate-verification' &&
      route !== 'entry-exit-logs' &&
      route !== 'security-incidents' &&
      route !== 'reports' &&
      route !== 'reports-utilization' &&
      route !== 'reports-requests' &&
      route !== 'reports-reassignment' &&
      route !== 'reports-maintenance' &&
      route !== 'reports-disposal' &&
      route !== 'superadmin-users' &&
      route !== 'superadmin-audit-logs' &&
      route !== 'superadmin-audit-details' &&
      route !== 'superadmin-config' &&
      route !== 'superadmin-analytics'
    ) {
      setSessionChecked(true);
      return;
    }

    const token = getToken();
    if (!token) {
      window.history.replaceState({}, '', '/login');
      setRouteInfo({ name: 'login' });
      setSessionChecked(true);
      return;
    }

    setSessionChecked(false);
    fetchCurrentUser(token)
      .then(replaceUser)
      .catch(() => {
        clearSession();
        window.history.replaceState({}, '', '/login');
        setRouteInfo({ name: 'login' });
      })
      .finally(() => setSessionChecked(true));
  }, [route]);

  useEffect(() => {
    const token = getToken();
    const expiry = getTokenExpiry(token);
    if (!token || expiry === null) {
      return;
    }

    const delay = Math.max(0, expiry * 1000 - Date.now());
    const timer = window.setTimeout(() => {
      clearSession();
      window.history.replaceState({}, '', '/login?session=expired');
      setRouteInfo({ name: 'login' });
    }, delay);

    return () => window.clearTimeout(timer);
  }, [route, sessionChecked]);

  const navigate = (to: string) => {
    window.history.pushState({}, '', to);
    setRouteInfo(currentRoute());
  };

  const signOut = () => {
    clearSession();
    navigate('/login');
  };

  const currentUser = getUser();
  const isEmployee = currentUser?.role === 'employee';

  useEffect(() => {
    if (sessionChecked && getToken()) {
      const user = getUser();
      if (
        user?.role === 'employee' &&
        route !== 'dashboard' &&
        route !== 'create-request' &&
        route !== 'my-requests' &&
        route !== 'my-requests-details' &&
        route !== 'my-assigned-assets' &&
        route !== 'my-consumption' &&
        route !== 'request-details' &&
        route !== 'scan-qr' &&
        route !== 'login' &&
        route !== 'forgot-password'
      ) {
        window.history.replaceState({}, '', '/dashboard');
        setRouteInfo({ name: 'dashboard' });
      }
      if (
        user?.role === 'guard' &&
        route !== 'dashboard' &&
        route !== 'gate-verification' &&
        route !== 'entry-exit-logs' &&
        route !== 'security-incidents' &&
        route !== 'gate-pass' &&
        route !== 'gate-pass-details' &&
        route !== 'scan-qr' &&
        route !== 'login' &&
        route !== 'forgot-password'
      ) {
        window.history.replaceState({}, '', '/dashboard');
        setRouteInfo({ name: 'dashboard' });
      }
      if (
        user?.role === 'host' &&
        route !== 'dashboard' &&
        route !== 'gate-pass' &&
        route !== 'gate-pass-details' &&
        route !== 'movement' &&
        route !== 'scan-qr' &&
        route !== 'login' &&
        route !== 'forgot-password'
      ) {
        window.history.replaceState({}, '', '/dashboard');
        setRouteInfo({ name: 'dashboard' });
      }
      if (
        user?.role !== 'admin' &&
        (route === 'maintenance' || route === 'administration')
      ) {
        window.history.replaceState({}, '', '/dashboard');
        setRouteInfo({ name: 'dashboard' });
      }
      if (
        user?.role !== 'superadmin' &&
        (route === 'superadmin-users' ||
          route === 'superadmin-audit-logs' ||
          route === 'superadmin-audit-details' ||
          route === 'superadmin-config' ||
          route === 'superadmin-analytics')
      ) {
        window.history.replaceState({}, '', '/dashboard');
        setRouteInfo({ name: 'dashboard' });
      }
    }
  }, [route, sessionChecked]);

  const handleSubRouteNav = (subRoute: string) => {
    if (subRoute === 'scan-qr') {
      navigate('/scan-qr');
      return;
    }

    if (currentUser?.role === 'superadmin') {
      if (subRoute === 'superadmin/users' || subRoute === 'superadmin-users' || subRoute === 'users') {
        navigate('/superadmin/users');
      } else if (
        subRoute === 'superadmin/audit-logs' ||
        subRoute === 'audit-logs' ||
        subRoute === 'superadmin-audit-logs'
      ) {
        navigate('/superadmin/audit-logs');
      } else if (subRoute.startsWith('superadmin/audit-logs/')) {
        navigate(`/${subRoute}`);
      } else if (
        subRoute === 'superadmin/analytics' ||
        subRoute === 'analytics' ||
        subRoute === 'superadmin-analytics'
      ) {
        navigate('/superadmin/analytics');
      } else if (
        subRoute === 'superadmin/config' ||
        subRoute === 'config' ||
        subRoute === 'superadmin-config'
      ) {
        navigate('/superadmin/config');
      } else if (subRoute === 'dashboard') {
        navigate('/superadmin/users');
      } else if (subRoute === 'signout' || subRoute === 'login' || subRoute === 'sign-out') {
        signOut();
      } else {
        navigate(`/${subRoute}`);
      }
      return;
    }

    if (isEmployee) {
      if (subRoute === 'dashboard') {
        navigate('/dashboard');
      } else if (subRoute === 'create-request') {
        navigate('/create-request');
      } else if (subRoute === 'my-requests') {
        navigate('/my-requests');
      } else if (subRoute === 'my-assigned-assets') {
        navigate('/my-assigned-assets');
      } else if (subRoute === 'my-consumption') {
        navigate('/my-consumption');
      } else if (subRoute.startsWith('my-requests/')) {
        navigate(`/${subRoute}`);
      } else if (subRoute.startsWith('requests/')) {
        const id = subRoute.slice('requests/'.length);
        navigate(`/my-requests/${id}`);
      } else if (subRoute === 'signout' || subRoute === 'login') {
        signOut();
      } else {
        // Unimplemented employee subroutes remain on dashboard for this phase
        navigate('/dashboard');
      }
      return;
    }

    if (currentUser?.role === 'guard') {
      if (subRoute === 'guard-dashboard' || subRoute === 'dashboard') {
        navigate('/dashboard');
      } else if (subRoute === 'gate-verification') {
        navigate('/gate-verification');
      } else if (subRoute === 'entry-exit-logs' || subRoute === 'logs') {
        navigate('/entry-exit-logs');
      } else if (subRoute === 'security-incidents' || subRoute === 'incidents') {
        navigate('/security-incidents');
      } else if (subRoute === 'gate-pass' || subRoute === 'gate pass') {
        navigate('/gate-pass');
      } else if (subRoute.startsWith('gate-pass/')) {
        navigate(`/${subRoute}`);
      } else if (subRoute === 'signout' || subRoute === 'login' || subRoute === 'sign-out') {
        signOut();
      } else {
        navigate('/dashboard');
      }
      return;
    }

    if (subRoute === 'movement' || subRoute === 'movement-activity') {
      navigate('/movement');
      return;
    }

    if (subRoute === 'maintenance') {
      navigate('/maintenance');
      return;
    }

    if (subRoute === 'administration') {
      navigate('/administration');
      return;
    }

    if (subRoute === 'dashboard') {
      navigate('/dashboard');
    } else if (subRoute === 'assets') {
      navigate('/assets');
    } else if (subRoute === 'consumables') {
      navigate('/consumables');
    } else if (subRoute === 'consumables/new') {
      navigate('/consumables/new');
    } else if (subRoute.startsWith('consumables/')) {
      navigate(`/${subRoute}`);
    } else if (subRoute === 'requests') {
      navigate('/requests');
    } else if (subRoute.startsWith('requests/')) {
      navigate(`/${subRoute}`);
    } else if (subRoute === 'gate-pass' || subRoute === 'gate pass') {
      navigate('/gate-pass');
    } else if (subRoute.startsWith('gate-pass/')) {
      navigate(`/${subRoute}`);
    } else if (subRoute === 'reports') {
      navigate('/reports');
    } else if (subRoute.startsWith('reports/')) {
      navigate(`/${subRoute}`);
    } else if (subRoute === 'signout' || subRoute === 'login') {
      signOut();
    } else if (subRoute.startsWith('assets/')) {
      navigate(`/${subRoute}`);
    } else {
      navigate(`/${subRoute}`);
    }
  };


  if (route === 'forgot-password') {
    return (
      <ForgotPasswordPage
        onBack={() => navigate('/login')}
        onNavigate={navigate}
      />
    );
  }

  if (!sessionChecked) {
    return null;
  }

  // Global Scan Asset QR Route (Accessible to all 5 authenticated roles)
  if (route === 'scan-qr' && getToken()) {
    return (
      <DashboardLayout
        role={currentUser?.role}
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      >
        <div style={{ padding: '12px 0' }}>
          <AssetQrScanModal
            isOpen={true}
            standalone={true}
            onClose={() => navigate('/dashboard')}
            onOpenAsset={
              currentUser?.role === 'admin'
                ? (assetId) => navigate(`/assets/${encodeURIComponent(assetId)}`)
                : undefined
            }
          />
        </div>
      </DashboardLayout>
    );
  }

  // Guard Role Route Boundary: Guard Dashboard and Gate Pass workflows
  if (currentUser?.role === 'guard' && getToken()) {
    if (route === 'dashboard') {
      return (
        <GuardDashboardPage
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }
    if (route === 'gate-verification') {
      return (
        <GuardGateVerificationPage
          passId={routeInfo.passId}
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }
    if (route === 'entry-exit-logs') {
      return (
        <GuardEntryExitLogsPage
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }
    if (route === 'security-incidents') {
      return (
        <GuardSecurityIncidentsPage
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }
    if (route === 'gate-pass-details') {
      return (
        <GatePassDetailsPage
          passId={routeInfo.passId || 'GP-2026-0012'}
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }
    if (route === 'gate-pass') {
      return (
        <GatePassPage
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }
    return (
      <GuardDashboardPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Reports Routes
  if (route === 'reports-disposal' && getToken()) {
    return (
      <DisposalReportPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  if (route === 'reports-maintenance' && getToken()) {
    return (
      <MaintenanceReportPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  if (route === 'reports-reassignment' && getToken()) {
    return (
      <ReassignmentReportPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  if (route === 'reports-requests' && getToken()) {
    return (
      <RequestsReportPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  if (route === 'reports-utilization' && getToken()) {
    return (
      <AssetUtilizationPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  if (route === 'reports' && getToken()) {
    return (
      <ReportsOverviewPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Gate Verification Route (Admin & Superadmin)
  if (route === 'gate-verification' && getToken()) {
    return (
      <GateVerificationPage
        passId={routeInfo.passId || ''}
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Gate Pass Details Route
  if (route === 'gate-pass-details' && getToken()) {
    return (
      <GatePassDetailsPage
        passId={routeInfo.passId || 'GP-2026-0012'}
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Movement Activity Route (Host & Admin)
  if (route === 'movement' && getToken()) {
    if (currentUser?.role === 'host' || currentUser?.role === 'admin' || currentUser?.role === 'superadmin') {
      return (
        <HostMovementActivityPage
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }
  }

  // Gate Pass List Route
  if (route === 'gate-pass' && getToken()) {
    if (currentUser?.role === 'host') {
      return (
        <HostGatePassesPage
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }
    return (
      <GatePassPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Add External Request Route
  if (route === 'add-external-request' && getToken()) {
    return (
      <AddExternalRequestPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Request Details Route
  if (route === 'request-details' && getToken()) {
    if (isEmployee) {
      return (
        <EmployeeRequestDetailsPage
          requestId={routeInfo.requestId || ''}
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }
    return (
      <RequestDetailsPage
        requestId={routeInfo.requestId || 'REQ-2026-0041'}
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Requests List Route
  if (route === 'requests' && getToken()) {
    return (
      <RequestsPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Add Consumable Route
  if (route === 'add-consumable' && getToken()) {
    return (
      <AddConsumablePage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Consumable Details Route
  if (route === 'consumable-details' && getToken()) {
    return (
      <ConsumableDetailsPage
        consumableId={routeInfo.consumableId || 'CON-2026-0101'}
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Consumables List Route
  if (route === 'consumables' && getToken()) {
    return (
      <ConsumablesPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Add Asset Route
  if (route === 'add-asset' && getToken()) {
    return (
      <AddNewAssetPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Asset Transfer Route
  if (route === 'asset-transfer' && getToken()) {
    return (
      <AssetTransferPage
        assetId={routeInfo.assetId || 'AST-NC-2026-0012'}
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Global Admin Maintenance Route
  if (route === 'maintenance' && getToken() && currentUser?.role === 'admin') {
    return (
      <MaintenancePage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Admin Administration Route
  if (route === 'administration' && getToken() && currentUser?.role === 'admin') {
    return (
      <AdministrationPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Asset Maintenance Route
  if (route === 'asset-maintenance' && getToken()) {
    return (
      <AssetMaintenancePage
        assetId={routeInfo.assetId || 'AST-NC-2026-0012'}
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Asset Details Route
  if (route === 'asset-details' && getToken()) {
    return (
      <AssetDetailsPage
        assetId={routeInfo.assetId || 'AST-NC-2026-0012'}
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Assets List Route
  if (route === 'assets' && getToken()) {
    return (
      <AssetsPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Dashboard Route
  if (route === 'dashboard' && getToken()) {
    if (isEmployee) {
      return (
        <EmployeeDashboardPage
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }

    if (currentUser?.role === 'host') {
      return (
        <HostDashboardPage
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }

    if (currentUser?.role === 'guard') {
      return (
        <GuardDashboardPage
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }

    if (currentUser?.role === 'superadmin') {
      return (
        <SuperAdminUserManagementPage
          onNavigate={handleSubRouteNav}
          onSignOut={signOut}
        />
      );
    }

    return (
      <DashboardPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // SuperAdmin User Management Route
  if (route === 'superadmin-users' && getToken()) {
    return (
      <SuperAdminUserManagementPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // SuperAdmin Audit Logs Route (Page 1)
  if (route === 'superadmin-audit-logs' && getToken()) {
    return (
      <SuperAdminAuditLogsPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // SuperAdmin Audit Details Route (Page 2)
  if (route === 'superadmin-audit-details' && getToken()) {
    return (
      <SuperAdminAuditDetailsPage
        eventId={routeInfo.auditEventId || ''}
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // SuperAdmin System Config Route
  if (route === 'superadmin-config' && getToken()) {
    return (
      <SuperAdminSystemConfigPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // SuperAdmin Platform Analytics Route
  if (route === 'superadmin-analytics' && getToken()) {
    return (
      <SuperAdminPlatformAnalyticsPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Employee Create Request Route
  if (route === 'create-request' && getToken()) {
    return (
      <EmployeeCreateRequestPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Employee My Requests Route
  if (route === 'my-requests' && getToken()) {
    return (
      <EmployeeMyRequestsPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Employee Request Details Route
  if (route === 'my-requests-details' && getToken()) {
    return (
      <EmployeeRequestDetailsPage
        requestId={routeInfo.requestId || ''}
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Employee My Assigned Assets Route
  if (route === 'my-assigned-assets' && getToken()) {
    return (
      <EmployeeMyAssignedAssetsPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }

  // Employee My Consumption Route
  if (route === 'my-consumption' && getToken()) {
    return (
      <EmployeeMyConsumptionPage
        onNavigate={handleSubRouteNav}
        onSignOut={signOut}
      />
    );
  }


  return (
    <LoginPage
      onForgot={() => navigate('/forgot-password')}
      onSignIn={() => navigate('/dashboard')}
    />
  );
}
