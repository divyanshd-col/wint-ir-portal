'use client';

import { signIn } from 'next-auth/react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
// Imported (not served from public/) because the middleware blocks public files before sign-in.
import logoLight from './wint-logo-light.png';
import logoDark from './wint-logo-dark.png';
import './login.css';

// Our own field messages, so the browser's bubble and hover tooltip (which ignore the page design) never show.
const Alert = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden><circle cx="8" cy="8" r="6.5" /><path d="M8 5v3.5M8 11h.01" /></svg>
);

function Field({ id, label, aside, error, ...input }: { id: string; label: string; aside?: React.ReactNode; error?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="login-field">
      <div className="login-label">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      <input {...input} id={id} name={id} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} />
      {error && <p className="login-field-error" id={`${id}-error`}><Alert />{error}</p>}
    </div>
  );
}

function LoginForm() {
  const searchParams = useSearchParams();
  const error = searchParams.get('error');
  const callbackUrl = searchParams.get('callbackUrl') || '/';
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading]   = useState(false);
  const [loginError, setLoginError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const problems = {
      email: !email ? 'Enter your email address.' : !email.toLowerCase().endsWith('@wintwealth.com') ? 'Use your @wintwealth.com email address.' : undefined,
      password: !password ? 'Enter your password.' : undefined,
    };
    setFieldErrors(problems);
    const firstBad = problems.email ? 'email' : problems.password ? 'password' : null;
    if (firstBad) {
      (e.target as HTMLFormElement).querySelector<HTMLInputElement>(`#${firstBad}`)?.focus();
      return;
    }
    setLoading(true);
    try {
      const result = await signIn('credentials', { email, password, callbackUrl, redirect: false });
      if (result?.error) {
        if (result.error !== 'CredentialsSignin') {
          setLoginError(result.error);
        } else {
          setLoginError('Invalid email or password.');
        }
      } else if (result?.url) {
        const defaultLanding = '/';

        try {
          const parsed = new URL(result.url, window.location.origin);
          if (parsed.origin !== window.location.origin) {
            const targetPath = parsed.pathname === '/' ? defaultLanding : parsed.pathname;
            window.location.href = targetPath + parsed.search + parsed.hash;
          } else {
            const targetPath = parsed.pathname === '/' ? defaultLanding : result.url;
            window.location.href = targetPath;
          }
        } catch {
          window.location.href = defaultLanding;
        }
      }
    } catch {
      setLoginError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="login-page">
      <img className="login-logo light" src={logoLight.src} alt="Wint" width={120} height={29} />
      <img className="login-logo dark" src={logoDark.src} alt="Wint" width={120} height={29} />

      <form className="login-card" onSubmit={handleSubmit} noValidate>
        <div className="login-body">
          <div>
            <h1>Sign in to your account</h1>
            <p className="login-lead">Investor Relations Portal. New here? Ask an admin to invite you.</p>
          </div>
          {(error || loginError) && (
            <p className="login-alert" role="alert"><Alert />{loginError || 'Sign-in failed. Please try again.'}</p>
          )}
          <Field
            id="email"
            label="Email"
            type="email"
            placeholder="name@wintwealth.com"
            value={email}
            onChange={e => { setEmail(e.target.value); setFieldErrors(f => ({ ...f, email: undefined })); }}
            error={fieldErrors.email}
            autoComplete="email"
            autoFocus
          />
          <Field
            id="password"
            label="Password"
            type="password"
            aside={<a href="mailto:ir@wintwealth.com">Trouble signing in?</a>}
            value={password}
            onChange={e => { setPassword(e.target.value); setFieldErrors(f => ({ ...f, password: undefined })); }}
            error={fieldErrors.password}
            autoComplete="current-password"
          />
        </div>
        <div className="login-foot">
          <button type="submit" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
        </div>
      </form>
    </main>
  );
}

export default function LoginClient() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
