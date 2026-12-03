import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth } from '../lib/api';
import { ErrorBox, Field } from '../components/ui';
import { Logo } from '../components/Logo';

export function Login() {
  const nav = useNavigate();
  const [user, setUser] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<{ token: string }>('/auth/login', { body: { user, password } });
      auth.set(r.token);
      nav('/');
    } catch (e: any) { setError(e.message); }
  };
  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <Logo />
        <Field label="Username" value={user} onChange={e => setUser(e.target.value)} autoFocus />
        <Field label="Password" type="password" value={password} onChange={e => setPassword(e.target.value)} />
        <ErrorBox error={error} />
        <button className="primary" type="submit" style={{ justifyContent: 'center' }}>Sign in</button>
      </form>
    </div>
  );
}
