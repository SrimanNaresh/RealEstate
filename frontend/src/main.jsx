import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import './styles.css';
import { AuthProvider, useAuth } from './lib/auth.jsx';
import { Loading, ToastProvider } from './components/ui.jsx';
import Shell from './components/Shell.jsx';
import { Login, Register, Forgot, Reset } from './pages/Auth.jsx';

const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Projects = lazy(() => import('./pages/Projects.jsx'));
const ProjectDetail = lazy(() => import('./pages/Projects.jsx').then(m => ({ default: m.ProjectDetail })));
const ProjectEdit = lazy(() => import('./pages/Projects.jsx').then(m => ({ default: m.ProjectEdit })));
const ProjectNew = lazy(() => import('./pages/Projects.jsx').then(m => ({ default: m.ProjectNew })));
const Layouts = lazy(() => import('./pages/Layouts.jsx'));
const LayoutEdit = lazy(() => import('./pages/Layouts.jsx').then(m => ({ default: m.LayoutEdit })));
const LayoutNew = lazy(() => import('./pages/Layouts.jsx').then(m => ({ default: m.LayoutNew })));
const LayoutDetail = lazy(() => import('./pages/LayoutDetail.jsx'));
const Plots = lazy(() => import('./pages/Plots.jsx'));
const PlotEdit = lazy(() => import('./pages/Plots.jsx').then(m => ({ default: m.PlotEdit })));
const PlotNew = lazy(() => import('./pages/Plots.jsx').then(m => ({ default: m.PlotNew })));
const PlotDetail = lazy(() => import('./pages/Plots.jsx').then(m => ({ default: m.PlotDetail })));
const PlotSplit = lazy(() => import('./pages/PlotSplit.jsx'));
const Customers = lazy(() => import('./pages/Customers.jsx'));
const CustomerDetail = lazy(() => import('./pages/Customers.jsx').then(m => ({ default: m.CustomerDetail })));
const Enquiries = lazy(() => import('./pages/Enquiries.jsx'));
const EnquiryDetail = lazy(() => import('./pages/Enquiries.jsx').then(m => ({ default: m.EnquiryDetail })));
const Followups = lazy(() => import('./pages/Followups.jsx'));
const SiteVisits = lazy(() => import('./pages/SiteVisits.jsx'));
const Bookings = lazy(() => import('./pages/Bookings.jsx'));
const PlotSales = lazy(() => import('./pages/PlotSales.jsx'));
const SellPlot = lazy(() => import('./pages/SellPlot.jsx'));
const BookingNew = lazy(() => import('./pages/BookingNew.jsx'));
const BookingDetail = lazy(() => import('./pages/BookingDetail.jsx'));
const Registrations = lazy(() => import('./pages/Finance.jsx').then(m => ({ default: m.Registrations })));
const Receipts = lazy(() => import('./pages/Finance.jsx').then(m => ({ default: m.Receipts })));
const Refunds = lazy(() => import('./pages/Finance.jsx').then(m => ({ default: m.Refunds })));
const Expenses = lazy(() => import('./pages/Finance.jsx').then(m => ({ default: m.Expenses })));
const Statement = lazy(() => import('./pages/Finance.jsx').then(m => ({ default: m.Statement })));
const Brokers = lazy(() => import('./pages/People.jsx').then(m => ({ default: m.Brokers })));
const BrokerDetail = lazy(() => import('./pages/People.jsx').then(m => ({ default: m.BrokerDetail })));
const Employees = lazy(() => import('./pages/People.jsx').then(m => ({ default: m.Employees })));
const Commissions = lazy(() => import('./pages/People.jsx').then(m => ({ default: m.Commissions })));
const Documents = lazy(() => import('./pages/Documents.jsx'));
const Reports = lazy(() => import('./pages/Reports.jsx'));
const Users = lazy(() => import('./pages/Admin.jsx').then(m => ({ default: m.Users })));
const Subscription = lazy(() => import('./pages/Admin.jsx').then(m => ({ default: m.Subscription })));
const Settings = lazy(() => import('./pages/Admin.jsx').then(m => ({ default: m.Settings })));
const Audit = lazy(() => import('./pages/Admin.jsx').then(m => ({ default: m.Audit })));
const Profile = lazy(() => import('./pages/Admin.jsx').then(m => ({ default: m.Profile })));
const SaasAdmin = lazy(() => import('./pages/SaasAdmin.jsx'));

function Gate() {
  const { me, loading } = useAuth();
  if (loading) return <Loading />;
  if (!me) return (
    <Routes>
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<Forgot />} />
      <Route path="/reset-password" element={<Reset />} />
      <Route path="*" element={<Login />} />
    </Routes>
  );
  const home = me.tenant ? <Dashboard /> : <Navigate to="/admin" replace />;
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={home} />
          <Route path="projects" element={<Projects />} />
          <Route path="projects/new" element={<ProjectNew />} />
          <Route path="projects/:id" element={<ProjectDetail />} />
          <Route path="projects/:id/edit" element={<ProjectEdit />} />
          <Route path="layouts" element={<Layouts />} />
          <Route path="layouts/new" element={<LayoutNew />} />
          <Route path="layouts/:id" element={<LayoutDetail />} />
          <Route path="layouts/:id/edit" element={<LayoutEdit />} />
          <Route path="plots" element={<Plots />} />
          <Route path="plots/new" element={<PlotNew />} />
          <Route path="plots/plan" element={<PlotSplit />} />
          <Route path="plots/:id" element={<PlotDetail />} />
          <Route path="plots/:id/edit" element={<PlotEdit />} />
          <Route path="customers" element={<Customers />} />
          <Route path="customers/:id" element={<CustomerDetail />} />
          <Route path="customers/:id/statement" element={<Statement />} />
          <Route path="enquiries" element={<Enquiries />} />
          <Route path="enquiries/:id" element={<EnquiryDetail />} />
          <Route path="followups" element={<Followups />} />
          <Route path="site-visits" element={<SiteVisits />} />
          <Route path="plot-sales" element={<PlotSales />} />
          <Route path="sell" element={<SellPlot />} />
          <Route path="bookings" element={<Bookings />} />
          <Route path="bookings/new" element={<BookingNew />} />
          <Route path="bookings/:id" element={<BookingDetail />} />
          <Route path="registrations" element={<Registrations />} />
          <Route path="receipts" element={<Receipts />} />
          <Route path="refunds" element={<Refunds />} />
          <Route path="expenses" element={<Expenses />} />
          <Route path="brokers" element={<Brokers />} />
          <Route path="brokers/:id" element={<BrokerDetail />} />
          <Route path="commissions" element={<Commissions />} />
          <Route path="employees" element={<Employees />} />
          <Route path="documents" element={<Documents />} />
          <Route path="reports" element={<Reports />} />
          <Route path="users" element={<Users />} />
          <Route path="subscription" element={<Subscription />} />
          <Route path="settings" element={<Settings />} />
          <Route path="audit" element={<Audit />} />
          <Route path="profile" element={<Profile />} />
          <Route path="admin" element={<SaasAdmin />} />
          <Route path="*" element={<div className="empty">Page not found.</div>} />
        </Route>
      </Routes>
    </Suspense>
  );
}

// PWA: prompt-style update so a new deploy never interrupts an unsaved form.
const updateSW = registerSW({
  onNeedRefresh() {
    const bar = document.createElement('div');
    bar.className = 'toast'; bar.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:300;display:flex;gap:10px;align-items:center';
    bar.innerHTML = 'A new version is available. <button class="btn sm">Update</button>';
    bar.querySelector('button').onclick = () => updateSW(true);
    document.body.appendChild(bar);
  },
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider><Gate /></AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
