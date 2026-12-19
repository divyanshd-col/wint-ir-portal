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

function Field({ id, label, error, ...input }: { id: string; label: string; error?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="login-field">
      <div className="login-box">
        {/* The blank placeholder lets CSS tell an empty field from a filled one, to float the label. */}
        <input {...input} id={id} name={id} placeholder=" " aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} />
        <label htmlFor={id}>{label}</label>
      </div>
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
      {/* Two empty frames around the card give the layered edge. */}
      <div className="login-frame">
        <div className="login-frame">
          <div className="login-card">
            <img className="login-logo light" src={logoLight.src} alt="Wint" width={168} height={40} />
            <img className="login-logo dark" src={logoDark.src} alt="Wint" width={168} height={40} />

            <h1>Sign in</h1>
            <p className="login-lead">Investor Relations Portal</p>

            <form onSubmit={handleSubmit} noValidate>
              {(error || loginError) && (
                <p className="login-alert" role="alert"><Alert />{loginError || 'Sign-in failed. Please try again.'}</p>
              )}
              <Field
                id="email"
                label="Wint Wealth email"
                type="email"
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
                value={password}
                onChange={e => { setPassword(e.target.value); setFieldErrors(f => ({ ...f, password: undefined })); }}
                error={fieldErrors.password}
                autoComplete="current-password"
              />
              <button type="submit" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
            </form>

            <div className="login-help">
              <p>No account yet? Ask an admin to invite you.</p>
              <p>Trouble signing in? <a href="mailto:ir@wintwealth.com">ir@wintwealth.com</a></p>
            </div>
          </div>
        </div>
      </div>
      <p className="login-copy">© {new Date().getFullYear()} Wint Wealth. All rights reserved.</p>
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
