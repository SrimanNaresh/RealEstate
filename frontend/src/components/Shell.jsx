import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { date } from '../lib/format.js';

const P = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  building: 'M4 21V5l8-3 8 3v16M9 21v-4h6v4M8 8h2M14 8h2M8 12h2M14 12h2',
  map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  users: 'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2',
  calendar: 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  book: 'M4 4h11a3 3 0 0 1 3 3v14H7a3 3 0 0 1-3-3zM4 18a3 3 0 0 1 3-3h11',
  stamp: 'M5 21h14M6 17h12v-3a3 3 0 0 0-3-3h-1V8a2 2 0 1 0-4 0v3H9a3 3 0 0 0-3 3z',
  rupee: 'M6 4h12M6 9h12M14 20L7 13h3a4 4 0 0 0 0-9',
  undo: 'M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
  wallet: 'M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l12-4v4M17 13h.01',
  handshake: 'M2 12l5-5 4 2 4-2 7 5-6 6-3-2-3 2zM11 9l-3 4',
  badge: 'M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z',
  file: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5',
  chart: 'M4 20V10M10 20V4M16 20v-8M22 20H2',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  card: 'M2 6h20v12H2zM2 10h20',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  menu: 'M3 6h18M3 12h18M3 18h18',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
};
export const Icon = ({ name, size }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width={size} height={size} aria-hidden="true"><path d={P[name]} /></svg>
);

export const NAV = [
  { group: 'Overview', items: [{ to: '/', label: 'Dashboard', icon: 'home', perm: null, end: true }] },
  { group: 'Inventory', items: [
    { to: '/projects', label: 'Projects', icon: 'building', perm: 'projects.view' },
    { to: '/layouts', label: 'Layouts', icon: 'map', perm: 'layouts.view' },
    { to: '/plots', label: 'Plots', icon: 'grid', perm: 'plots.view' },
  ] },
  { group: 'Sales CRM', items: [
    { to: '/customers', label: 'Customers', icon: 'users', perm: 'customers.view' },
    { to: '/enquiries', label: 'Enquiries', icon: 'flag', perm: 'enquiries.view' },
    { to: '/followups', label: 'Follow-ups', icon: 'phone', perm: 'followups.view' },
    { to: '/site-visits', label: 'Site visits', icon: 'calendar', perm: 'site_visits.view' },
  ] },
  { group: 'Transactions', items: [
    { to: '/bookings', label: 'Bookings', icon: 'book', perm: 'bookings.view' },
    { to: '/registrations', label: 'Registrations', icon: 'stamp', perm: 'registrations.view' },
    { to: '/receipts', label: 'Receipts', icon: 'rupee', perm: 'receipts.view' },
    { to: '/refunds', label: 'Refunds', icon: 'undo', perm: 'refunds.view' },
    { to: '/expenses', label: 'Expenses', icon: 'wallet', perm: 'expenses.view' },
  ] },
  { group: 'Partners & team', items: [
    { to: '/brokers', label: 'Brokers', icon: 'handshake', perm: 'brokers.view' },
    { to: '/commissions', label: 'Commissions', icon: 'badge', perm: 'commissions.view' },
    { to: '/employees', label: 'Employees', icon: 'users', perm: 'employees.view' },
  ] },
  { group: 'Insights', items: [
    { to: '/documents', label: 'Documents', icon: 'file', perm: 'documents.view' },
    { to: '/reports', label: 'Reports', icon: 'chart', perm: 'reports.view' },
  ] },
  { group: 'Administration', items: [
    { to: '/users', label: 'Users & roles', icon: 'shield', perm: 'users.view' },
    { to: '/subscription', label: 'Subscription', icon: 'card', perm: 'subscription.view' },
    { to: '/settings', label: 'Settings', icon: 'gear', perm: 'settings.view' },
    { to: '/audit', label: 'Audit log', icon: 'list', perm: 'audit.view' },
  ] },
];

export default function Shell() {
  const { me, can, logout, switchTenant } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  const t = me.tenant;
  const groups = NAV.map(g => ({ ...g, items: g.items.filter(i => !i.perm || can(i.perm)) })).filter(g => g.items.length);
  const trialDays = t?.status === 'TRIAL' && t.trial_end ? Math.ceil((new Date(t.trial_end) - Date.now()) / 86400000) : null;
  const mobileItems = [NAV[0].items[0], ...['/followups', '/plots', '/bookings', '/customers'].map(p => NAV.flatMap(g => g.items).find(i => i.to === p)).filter(i => i && can(i.perm))].slice(0, 5);

  return (
    <div className="shell">
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="logo"><img src="/icons/icon.svg" alt="" />PromoterDesk</div>
        {me.user.is_super_admin && <div className="nav-group"><div className="nav-group-title">Platform</div>
          <NavLink className="nav-link" to="/admin"><Icon name="shield" />SaaS admin</NavLink></div>}
        {t && groups.map(g => (
          <div className="nav-group" key={g.group}>
            <div className="nav-group-title">{g.group}</div>
            {g.items.map(i => <NavLink key={i.to} to={i.to} end={i.end} className="nav-link"><Icon name={i.icon} />{i.label}</NavLink>)}
          </div>
        ))}
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon menu-btn" onClick={() => setOpen(true)} aria-label="Open menu"><Icon name="menu" /></button>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t?.company_name || 'Platform administration'}</div>
            {t && <div className="small muted hide-sm">{t.plan_name || 'Trial'} · {t.status}{t.trial_end && t.status === 'TRIAL' ? ` until ${date(t.trial_end)}` : ''}</div>}
          </div>
          <span className="spacer" />
          {me.tenants?.length > 1 && (
            <select className="input hide-sm" style={{ width: 200 }} value={t?.id || ''} onChange={async e => { await switchTenant(e.target.value); nav('/'); }} aria-label="Switch workspace">
              {me.tenants.map(x => <option key={x.id} value={x.id}>{x.company_name}</option>)}
            </select>
          )}
          <NavLink to="/profile" className="btn ghost hide-sm">{me.user.name}</NavLink>
          <button className="btn ghost icon" onClick={logout} title="Sign out" aria-label="Sign out"><Icon name="logout" /></button>
        </header>
        {t?.read_only && <div className="banner error">Your subscription is {t.status.toLowerCase()}. The workspace is read-only — records can be viewed and exported. {can('subscription.view') && <NavLink to="/subscription">Renew or upgrade</NavLink>}</div>}
        {trialDays !== null && trialDays <= 5 && trialDays >= 0 && <div className="banner warn">Trial ends in {trialDays} day{trialDays === 1 ? '' : 's'}. <NavLink to="/subscription">Choose a plan</NavLink></div>}
        <main className="content"><Outlet /></main>
        {t && <nav className="mobile-nav">{mobileItems.map(i => <NavLink key={i.to} to={i.to} end={i.end}><Icon name={i.icon} />{i.label}</NavLink>)}</nav>}
      </div>
    </div>
  );
}
