import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
  place: 'M12 21s7-6.2 7-11.5a7 7 0 1 0-14 0C5 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  tick: 'M5 12.5l4.5 4.5L19 7.5',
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
  close: 'M6 6l12 12M18 6L6 18',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5',
  chevron: 'M6 9l6 6 6-6',
  next: 'M9 6l6 6-6 6',
  pin: 'M9 4h6M10 4v6l-3 4h10l-3-4V4M12 14v7',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
};
export const Icon = ({ name, size }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" width={size} height={size} aria-hidden="true"><path d={P[name]} /></svg>
);

export const NAV = [
  { group: 'Overview', items: [{ to: '/', label: 'Dashboard', icon: 'home', perm: null, end: true }] },
  { group: 'Inventory', items: [
    { to: '/projects', label: 'Projects', icon: 'building', perm: 'projects.view', sub: [{ to: '/projects/new', label: 'New project', perm: 'projects.create' }] },
    { to: '/layouts', label: 'Layouts', icon: 'map', perm: 'layouts.view', sub: [{ to: '/layouts/new', label: 'New layout', perm: 'layouts.create' }] },
    { to: '/plots', label: 'Plots', icon: 'grid', perm: 'plots.view', sub: [{ to: '/plots/new', label: 'Add plot', perm: 'plots.create' }, { to: '/plots/plan', label: 'Plan plots' }] },
  ] },
  { group: 'Sell plot', items: [
    { to: '/sell', label: 'Sell a plot', icon: 'handshake', perm: 'bookings.create', noList: true },
    { to: '/plot-sales', label: 'Sold & booked plots', icon: 'map', perm: 'plots.view', noList: true },
  ] },
  { group: 'Sales CRM', items: [
    { to: '/customers', label: 'Customers', icon: 'users', perm: 'customers.view' },
    { to: '/enquiries', label: 'Enquiries', icon: 'flag', perm: 'enquiries.view' },
    { to: '/followups', label: 'Follow-ups', icon: 'phone', perm: 'followups.view' },
    { to: '/site-visits', label: 'Site visits', icon: 'calendar', perm: 'site_visits.view' },
  ] },
  { group: 'Transactions', items: [
    { to: '/bookings', label: 'Bookings', icon: 'book', perm: 'bookings.view', sub: [{ to: '/bookings/new', label: 'New booking', perm: 'bookings.create' }] },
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

/** Desktop with the side menu hidden: the same menu across the top, each group a drop-down (a group of one is a plain link). */
function TopMenu({ groups, path, isActive }) {
  const [openG, setOpenG] = useState(null);
  const box = useRef(null);
  useEffect(() => { setOpenG(null); }, [path]);
  useEffect(() => {
    if (!openG) return undefined;
    const away = e => { if (!box.current?.contains(e.target)) setOpenG(null); };
    const esc = e => { if (e.key === 'Escape') setOpenG(null); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [openG]);
  // choosing a page closes the drop-down, also when it is the page already open (the path does not change then);
  // so does moving on to the page with the keyboard
  const chosen = e => { if (e.target.closest('a')) setOpenG(null); };
  const left = e => { if (e.relatedTarget && !box.current?.contains(e.relatedTarget)) setOpenG(null); };
  return (
    <nav className="topnav" ref={box} aria-label="Main menu" onClick={chosen} onBlur={left}>
      {groups.map(g => (g.items.length === 1
        ? <NavLink key={g.group} to={g.items[0].to} end={g.items[0].end} className="topnav-item"><Icon name={g.items[0].icon} />{g.items[0].label}</NavLink>
        : (
          <div key={g.group} className="topnav-group" onMouseEnter={() => { if (openG) setOpenG(g.group); }}>
            <button type="button" className={`topnav-item${g.items.some(isActive) ? ' active' : ''}${openG === g.group ? ' open' : ''}`} aria-expanded={openG === g.group} aria-haspopup="true"
              onClick={() => setOpenG(o => (o === g.group ? null : g.group))}>{g.group}<span className="topnav-caret" aria-hidden="true"><Icon name="chevron" /></span></button>
            {openG === g.group && <MegaPanel group={g} isActive={isActive} />}
          </div>
        )))}
    </nav>
  );
}

/** Colours of the cards in a top-menu panel, in turn: [icon from, icon to, top line]. */
const CARD_TONES = [['#4f46e5', '#7c83f7'], ['#059669', '#34c38f'], ['#d97706', '#f5b041'], ['#0284c7', '#38bdf8'], ['#db2777', '#f472b6'], ['#7c3aed', '#a78bfa']];

/** A card's links: the page's own links (New …) first, List last. */
const withList = i => [...(i.sub || []), { to: i.to, label: i.noList ? 'Open' : 'List', end: true }];

/** Top-menu drop-down: the group's name, how many pages and a search box, then a card per page with its links (List, New …). */
function MegaPanel({ group, isActive }) {
  const [q, setQ] = useState('');
  // keep the panel on the screen: shift it left when it would run past the right edge
  const panel = useRef(null), [dx, setDx] = useState(0);
  useLayoutEffect(() => {
    const r = panel.current?.getBoundingClientRect(); if (!r) return;
    const over = r.right - dx - (window.innerWidth - 16);
    setDx(over > 0 ? -over : 0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // the search box takes the typing once the panel is in place (focused without scrolling the page)
  const search = useRef(null);
  useEffect(() => { search.current?.focus({ preventScroll: true }); }, []);
  const needle = q.trim().toLowerCase();
  const cards = group.items.map((i, n) => ({ ...i, tone: CARD_TONES[n % CARD_TONES.length], links: withList(i) }))
    .map(c => (!needle || c.label.toLowerCase().includes(needle) ? c : { ...c, links: c.links.filter(x => x.label.toLowerCase().includes(needle)) }))
    .filter(c => c.links.length);
  return (
    <div ref={panel} className="mega" role="menu" style={dx ? { left: dx } : undefined}>
      <div className="mega-head">
        <span className="mega-icon"><Icon name={GROUP_ICON[group.group] || group.items[0].icon} /></span>
        <strong>{group.group}</strong><span className="muted small">· {group.items.length} {group.items.length === 1 ? 'section' : 'sections'}</span>
        <label className="mega-search"><Icon name="search" />
          <input ref={search} value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${group.group}`} aria-label={`Search ${group.group}`}
            onKeyDown={e => { if (e.key === 'Escape' && q) { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setQ(''); } }} /></label>
      </div>
      <div className="mega-cards">
        {cards.map(c => (
          <div key={c.to} className={`mega-card${isActive(c) ? ' here' : ''}`} style={{ '--tone': c.tone[0], '--tone-2': c.tone[1] }}>
            <div className="mega-card-head"><span className="mega-card-icon"><Icon name={c.icon} /></span>{c.label}</div>
            {c.links.map(x => <NavLink key={x.to} to={x.to} end={x.end} role="menuitem" className="mega-link"><Icon name="next" />{x.label}</NavLink>)}
          </div>
        ))}
        {!cards.length && <div className="muted small" style={{ padding: 8 }}>Nothing in {group.group} matches “{q.trim()}”.</div>}
      </div>
    </div>
  );
}

/** Icon of each menu group in the side menu (a group of one shows its item's own icon). */
const GROUP_ICON = { 'Sell plot': 'handshake', Platform: 'shield', Overview: 'home', Inventory: 'building', 'Sales CRM': 'users', Transactions: 'wallet', 'Partners & team': 'handshake', Insights: 'chart', Administration: 'gear' };

export default function Shell() {
  const { me, can, logout, switchTenant } = useAuth();
  const [open, setOpen] = useState(false); // phone: the menu drawer
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebarCollapsed') === '1'); // desktop: side menu hidden, menu across the top
  const dock = c => { localStorage.setItem('sidebarCollapsed', c ? '1' : '0'); setCollapsed(c); setOpen(false); };
  // phone: the button opens the menu drawer; desktop: it switches between the side menu and the menu across the top
  const toggleMenu = () => {
    if (window.matchMedia('(max-width: 860px)').matches) { setOpen(o => !o); return; }
    dock(!collapsed);
  };
  useEffect(() => {
    if (!open) return undefined;
    const esc = e => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  const t = me.tenant;
  const platform = me.user.is_super_admin ? [{ group: 'Platform', items: [{ to: '/admin', label: 'SaaS admin', icon: 'shield' }] }] : [];
  const allowed = [...platform, ...(t ? NAV.map(g => ({ ...g, items: g.items.filter(i => !i.perm || can(i.perm)).map(i => ({ ...i, sub: (i.sub || []).filter(x => !x.perm || can(x.perm)) })) })).filter(g => g.items.length) : [])];
  // menu filter: items whose name (or group name) has the text typed
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const groups = !needle ? allowed : allowed.map(g => (g.group.toLowerCase().includes(needle) ? g : { ...g, items: g.items.filter(i => i.label.toLowerCase().includes(needle)) })).filter(g => g.items.length);
  const firstMatch = groups[0]?.items[0];
  useEffect(() => { setQ(''); }, [loc.pathname]);
  const isActive = i => (i.end ? loc.pathname === i.to : loc.pathname === i.to || loc.pathname.startsWith(`${i.to}/`));
  // parent menus opened (click the name or ›); kept in this browser; at first only the one with the page open now
  const [opened, setOpened] = useState(() => {
    try { const saved = JSON.parse(localStorage.getItem('navOpen')); if (Array.isArray(saved)) return new Set(saved); } catch { /* none saved */ }
    return new Set(allowed.filter(g => g.items.some(isActive)).map(g => g.group));
  });
  const toggleGroup = name => setOpened(s => { const n = new Set(s); if (n.has(name)) n.delete(name); else n.add(name); localStorage.setItem('navOpen', JSON.stringify([...n])); return n; });
  const topGroups = allowed;
  const trialDays = t?.status === 'TRIAL' && t.trial_end ? Math.ceil((new Date(t.trial_end) - Date.now()) / 86400000) : null;
  const mobileItems = [NAV[0].items[0], ...['/followups', '/plots', '/bookings', '/customers'].map(p => NAV.flatMap(g => g.items).find(i => i.to === p)).filter(i => i && can(i.perm))].slice(0, 5);

  return (
    <div className={`shell ${collapsed ? 'collapsed' : ''}`}>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="sidebar-head">
        <div className="logo"><img src="/icons/icon.svg" alt="" />PromoterDesk
          {open && <span className="logo-actions">
            <button type="button" onClick={() => setOpen(false)} title="Close the menu" aria-label="Close the menu"><Icon name="close" /></button>
          </span>}
        </div>
        {t && (
          <div className="nav-filter" role="search">
            <Icon name="search" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search menu…" aria-label="Search the menu"
              onKeyDown={e => {
                if (e.key === 'Enter' && firstMatch) { e.preventDefault(); nav(firstMatch.to); }
                if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); }
              }} />
            {q && <button type="button" onClick={() => setQ('')} title="Clear" aria-label="Clear the filter"><Icon name="close" /></button>}
          </div>
        )}
        </div>
        {/* only the menu items scroll; the logo and the filter stay in place */}
        <div className="nav-scroll">
          {needle && !groups.length && <div className="nav-empty">No menu item matches “{q.trim()}”.</div>}
          {groups.map(g => {
            // a group of one item (Dashboard, SaaS admin) is a plain link; the others open their items under them
            if (allowed.find(x => x.group === g.group).items.length === 1) {
              const i = g.items[0];
              return <NavLink key={g.group} to={i.to} end={i.end} className="nav-parent"><Icon name={i.icon} /><span className="nav-parent-name">{i.label}</span></NavLink>;
            }
            const isOpen = !!needle || opened.has(g.group), here = g.items.some(isActive);
            return (
              <div className={`nav-group${isOpen ? ' open' : ''}`} key={g.group}>
                <button type="button" className={`nav-parent${here ? ' here' : ''}`} aria-expanded={isOpen} onClick={() => toggleGroup(g.group)}>
                  <Icon name={GROUP_ICON[g.group] || g.items[0].icon} /><span className="nav-parent-name">{g.group}</span>
                  <span className="nav-caret" aria-hidden="true"><Icon name="next" /></span>
                </button>
                {isOpen && <div className="nav-children">{g.items.map(i => <NavLink key={i.to} to={i.to} end={i.end} className="nav-link nav-child"><Icon name={i.icon} />{i.label}</NavLink>)}</div>}
              </div>
            );
          })}
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon menu-btn" onClick={toggleMenu} aria-label="Menu" aria-expanded={open || !collapsed} title={collapsed ? 'Show the menu' : 'Hide the menu'}><Icon name="menu" /></button>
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
        {collapsed && topGroups.length > 0 && <TopMenu groups={topGroups} path={loc.pathname} isActive={isActive} />}
        {t?.read_only && <div className="banner error">Your subscription is {t.status.toLowerCase()}. The workspace is read-only — records can be viewed and exported. {can('subscription.view') && <NavLink to="/subscription">Renew or upgrade</NavLink>}</div>}
        {trialDays !== null && trialDays <= 5 && trialDays >= 0 && <div className="banner warn">Trial ends in {trialDays} day{trialDays === 1 ? '' : 's'}. <NavLink to="/subscription">Choose a plan</NavLink></div>}
        <main className="content"><Outlet /></main>
        {t && <nav className="mobile-nav">{mobileItems.map(i => <NavLink key={i.to} to={i.to} end={i.end}><Icon name={i.icon} />{i.label}</NavLink>)}</nav>}
      </div>
    </div>
  );
}
