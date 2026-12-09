import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { ErrorBox, Field, Spinner, useAsync } from '../components/ui.jsx';
import { money0 } from '../lib/format.js';

function AuthCard({ title, sub, children, wide }) {
  return (
    <div className="auth-wrap">
      <div className={`auth-card ${wide ? 'wide' : ''}`}>
        <div className="brand"><img src="/icons/icon.svg" alt="" />PromoterDesk</div>
        <h1>{title}</h1>
        {sub && <p className="muted" style={{ marginTop: 4 }}>{sub}</p>}
        <div className="mt">{children}</div>
      </div>
    </div>
  );
}

export function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tenants, setTenants] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e, tenantId) => {
    e?.preventDefault(); setBusy(true); setErr(null);
    try {
      const r = await login(email.trim(), password, tenantId);
      if (r.select_tenant) setTenants(r.tenants); else nav('/', { replace: true });
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  if (tenants) return (
    <AuthCard title="Choose a workspace" sub="Your account has access to more than one promoter company.">
      <ErrorBox error={err} />
      <div className="stack">{tenants.map(t => (
        <button key={t.id} className="btn" style={{ justifyContent: 'space-between', height: 44 }} disabled={busy} onClick={() => submit(null, t.id)}>
          <span>{t.company_name}</span><span className="badge">{t.status}</span>
        </button>))}</div>
      <p className="mt"><button className="link-btn" onClick={() => setTenants(null)}>Back</button></p>
    </AuthCard>
  );
  return (
    <AuthCard title="Sign in" sub="Manage projects, plots, customers and collections.">
      <form onSubmit={submit} className="stack">
        <ErrorBox error={err} />
        <Field label="Email"><input className="input" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required autoFocus /></Field>
        <Field label="Password"><input className="input" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></Field>
        <button className="btn primary" style={{ height: 40 }} disabled={busy}>{busy ? <Spinner /> : 'Sign in'}</button>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <Link to="/forgot-password">Forgot password?</Link>
          <Link to="/register">Start free trial</Link>
        </div>
      </form>
    </AuthCard>
  );
}

export function Register() {
  const { acceptToken } = useAuth();
  const nav = useNavigate();
  const plans = useAsync(() => api.get('/public/plans'), []);
  const [v, setV] = useState({ company_name: '', contact_person: '', email: '', mobile: '', city: '', state: '', password: '', confirm: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = k => e => setV({ ...v, [k]: e.target.value });
  const submit = async e => {
    e.preventDefault();
    if (v.password !== v.confirm) { setErr({ message: 'Passwords do not match' }); return; }
    setBusy(true); setErr(null);
    try {
      const { confirm, ...body } = v; // eslint-disable-line no-unused-vars
      const r = await api.post('/auth/register', body);
      await acceptToken(r.access_token); nav('/', { replace: true });
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  const trial = (plans.data || []).find(p => p.code === 'TRIAL');
  return (
    <AuthCard wide title="Create your promoter workspace" sub={`Free trial${trial?.trial_days ? ` for ${trial.trial_days} days` : ''} — no card required. You become the Company Admin.`}>
      <form onSubmit={submit}>
        <ErrorBox error={err} />
        <div className="form-grid">
          <Field label="Company name" required full><input className="input" value={v.company_name} onChange={set('company_name')} required /></Field>
          <Field label="Contact person" required><input className="input" value={v.contact_person} onChange={set('contact_person')} required /></Field>
          <Field label="Mobile" required><input className="input" inputMode="tel" value={v.mobile} onChange={set('mobile')} required /></Field>
          <Field label="Email (login)" required full><input className="input" type="email" value={v.email} onChange={set('email')} required /></Field>
          <Field label="City"><input className="input" value={v.city} onChange={set('city')} /></Field>
          <Field label="State"><input className="input" value={v.state} onChange={set('state')} /></Field>
          <Field label="Password" required hint="At least 8 characters, with a letter and a number"><input className="input" type="password" autoComplete="new-password" value={v.password} onChange={set('password')} required /></Field>
          <Field label="Confirm password" required><input className="input" type="password" autoComplete="new-password" value={v.confirm} onChange={set('confirm')} required /></Field>
        </div>
        <button className="btn primary mt" style={{ height: 40, width: '100%' }} disabled={busy}>{busy ? <Spinner /> : 'Create workspace'}</button>
        <p className="mt">Already registered? <Link to="/">Sign in</Link></p>
      </form>
      {plans.data?.length > 1 && (
        <div className="mt">
          <h3>Plans after trial</h3>
          <div className="grid g3 mt">{plans.data.filter(p => p.code !== 'TRIAL').map(p => (
            <div key={p.id} className="card card-pad"><strong>{p.name}</strong><div className="k-value" style={{ fontSize: 18 }}>{money0(p.price)}<span className="small muted">/{(p.billing_cycle || '').toLowerCase()}</span></div>
              <div className="small muted">{p.max_projects ?? '∞'} projects · {p.max_users ?? '∞'} users · {p.max_plots ?? '∞'} plots</div></div>))}</div>
        </div>
      )}
    </AuthCard>
  );
}

export function Forgot() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(null);
  const [err, setErr] = useState(null);
  const submit = async e => { e.preventDefault(); setErr(null); try { setDone((await api.post('/auth/forgot-password', { email })).message); } catch (x) { setErr(x); } };
  return (
    <AuthCard title="Reset your password" sub="We'll email you a secure link valid for a limited time.">
      {done ? <div className="alert success">{done}</div> : (
        <form onSubmit={submit} className="stack">
          <ErrorBox error={err} />
          <Field label="Email"><input className="input" type="email" value={email} onChange={e => setEmail(e.target.value)} required autoFocus /></Field>
          <button className="btn primary">Send reset link</button>
        </form>)}
      <p className="mt"><Link to="/">Back to sign in</Link></p>
    </AuthCard>
  );
}

export function Reset() {
  const [sp] = useSearchParams();
  const [pw, setPw] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState(null);
  const submit = async e => { e.preventDefault(); setErr(null); try { await api.post('/auth/reset-password', { token: sp.get('token'), password: pw }); setDone(true); } catch (x) { setErr(x); } };
  return (
    <AuthCard title="Choose a new password">
      {done ? <div className="alert success">Password updated. You can now sign in.</div> : (
        <form onSubmit={submit} className="stack">
          <ErrorBox error={err} />
          <Field label="New password" hint="At least 8 characters, with a letter and a number"><input className="input" type="password" value={pw} onChange={e => setPw(e.target.value)} required autoFocus /></Field>
          <button className="btn primary">Update password</button>
        </form>)}
      <p className="mt"><Link to="/">Back to sign in</Link></p>
    </AuthCard>
  );
}
