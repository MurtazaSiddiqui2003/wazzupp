import { useEffect, useState } from 'react';

const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/$/, '');

export default function App() {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ username: '', email: '', password: '' });
  const [token, setToken] = useState(() => localStorage.getItem('wazzupp_token') || '');
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(Boolean(localStorage.getItem('wazzupp_token')));
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!token) {
      setCheckingSession(false);
      return;
    }
    fetch(`${API_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Session expired. Please log in again.');
        setUser(data.user);
      })
      .catch((error) => {
        localStorage.removeItem('wazzupp_token');
        setToken('');
        setMessage(error.message);
      })
      .finally(() => setCheckingSession(false));
  }, [token]);

  function updateField(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setLoading(true);
    setMessage('');
    try {
      const response = await fetch(`${API_URL}/api/auth/${mode === 'register' ? 'register' : 'login'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Something went wrong.');
      localStorage.setItem('wazzupp_token', data.token);
      setUser(data.user);
      setToken(data.token);
      setForm({ username: '', email: '', password: '' });
    } catch (error) {
      setMessage(error.message || 'Unable to connect to Wazzupp. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  function logout() {
    localStorage.removeItem('wazzupp_token');
    setToken('');
    setUser(null);
    setMessage('');
    setMode('login');
  }

  if (checkingSession) {
    return <main className="app-shell"><section className="welcome-card"><div className="brand-mark">W</div><p className="subtitle">Restoring your session…</p></section></main>;
  }

  if (user) {
    return (
      <main className="app-shell">
        <section className="welcome-card account-card">
          <div className="brand-mark">W</div>
          <p className="eyebrow">WELCOME TO WAZZUPP</p>
          <h1>Hey, {user.username}<span>.</span></h1>
          <p className="subtitle">Your account is ready. Real-time conversations are coming next.</p>
          <div className="account-details"><span>Signed in as</span><strong>{user.email}</strong></div>
          <button className="primary-button" onClick={logout}>Log out</button>
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <section className="welcome-card auth-card">
        <div className="brand-mark">W</div>
        <p className="eyebrow">REAL-TIME MESSAGING</p>
        <h1>Wazzupp<span>.</span></h1>
        <p className="subtitle">Your conversations, instantly.</p>
        <div className="mode-switch" role="tablist" aria-label="Account access">
          <button className={mode === 'login' ? 'mode active' : 'mode'} onClick={() => { setMode('login'); setMessage(''); }}>Log in</button>
          <button className={mode === 'register' ? 'mode active' : 'mode'} onClick={() => { setMode('register'); setMessage(''); }}>Create account</button>
        </div>
        <form onSubmit={handleSubmit}>
          {mode === 'register' && (
            <label>Username<input name="username" value={form.username} onChange={updateField} placeholder="Choose a username" minLength="3" maxLength="24" required autoComplete="username" /></label>
          )}
          <label>Email address<input name="email" type="email" value={form.email} onChange={updateField} placeholder="you@example.com" required autoComplete="email" /></label>
          <label>Password<input name="password" type="password" value={form.password} onChange={updateField} placeholder="At least 8 characters" minLength="8" required autoComplete={mode === 'register' ? 'new-password' : 'current-password'} /></label>
          {message && <p className="form-message" role="alert">{message}</p>}
          <button className="primary-button" type="submit" disabled={loading}>{loading ? 'Please wait…' : mode === 'register' ? 'Create your account' : 'Log in to Wazzupp'}</button>
        </form>
        <p className="secure-note">Protected sign-in · Your password is never displayed</p>
      </section>
    </main>
  );
}
