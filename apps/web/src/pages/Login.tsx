import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth } from '../lib/api';
import { ErrorBox, Field } from '../components/ui';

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
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <div className="login">
      <form className="card form" onSubmit={submit}>
        <div className="brand" style={{ color: 'var(--text)', padding: 0 }}><span className="brand-mark" style={{ color: '#fff' }}>P</span>Proxpool</div>
        <Field label="Username"><input value={user} onChange={e => setUser(e.target.value)} autoFocus /></Field>
        <Field label="Password"><input type="password" value={password} onChange={e => setPassword(e.target.value)} /></Field>
        <ErrorBox error={error} />
        <button className="primary" type="submit">Sign in</button>
      </form>
    </div>
  );
}
