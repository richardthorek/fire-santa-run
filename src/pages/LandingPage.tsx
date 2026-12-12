/**
 * LandingPage - Public front door.
 * Families first: find your town's Santa run or watch the live demo, no account needed.
 * Brigades second: what organisers get, what it costs, and the sign-in path.
 */

import { useEffect } from 'react';
import type { CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context';
// Direct imports: the components/hooks barrels drag mapbox-gl into this public page's chunk.
import { SEO } from '../components/SEO';

const sectionHeading: CSSProperties = {
  fontFamily: 'var(--font-heading)',
  fontSize: 'clamp(1.6rem, 4vw, 2.1rem)',
  color: 'var(--fire-red)',
  marginBottom: '0.75rem',
  textAlign: 'center',
};

const card: CSSProperties = {
  backgroundColor: 'white',
  borderRadius: '16px',
  padding: '1.5rem',
  border: '1px solid var(--neutral-200)',
  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.06)',
};

const cardHeading: CSSProperties = {
  fontFamily: 'var(--font-heading)',
  fontSize: '1.2rem',
  color: 'var(--neutral-900)',
  marginBottom: '0.4rem',
};

const bodyText: CSSProperties = {
  color: 'var(--neutral-800)',
  lineHeight: 1.55,
  fontSize: '1rem',
  margin: 0,
};

const FAMILY_STEPS = [
  {
    title: 'Find your town',
    body: 'Search for your local fire brigade or community group, or use the QR code or link they share.',
  },
  {
    title: 'Open the link',
    body: 'It works in any phone browser. No app to download and no account to create.',
  },
  {
    title: 'Watch Santa come to you',
    body: 'See the truck move on the map as it drives, with an estimate of when it reaches your street.',
  },
];

const BRIGADE_FEATURES = [
  { title: 'Plan the route', body: 'Add stops, drag to reorder, and let route optimisation find the quickest loop.' },
  { title: 'Drive it with guidance', body: 'Turn-by-turn directions with spoken prompts for the driver.' },
  { title: 'Share one link', body: 'A tracking link and printable QR code for your socials, letterbox drops and school newsletters.' },
  { title: 'Run it as a team', body: 'Invite members, add your brigade branding, and see how many people followed along.' },
];

export function LandingPage() {
  const { isAuthenticated, isLoading } = useAuth();
  const navigate = useNavigate();
  const isDevMode = import.meta.env.VITE_DEV_MODE === 'true';

  // Redirect if already authenticated
  useEffect(() => {
    if (isAuthenticated && !isLoading) {
      navigate('/dashboard', { replace: true });
    }
  }, [isAuthenticated, isLoading, navigate]);

  const handleLogin = () => {
    navigate('/login');
  };

  // No auth gate here: this is the public front door and must paint immediately.
  // If the visitor turns out to be signed in, the effect above redirects them
  // to the dashboard once the background session restore completes.

  return (
    <>
      <SEO
        title="Fire Santa Run - Track Santa in Real-Time"
        description="Track Santa in real-time as your local fire brigade or community group brings Christmas joy to your neighbourhood. Plan routes, share tracking links, and spread holiday cheer!"
      />
      <div style={{ minHeight: '100vh', backgroundColor: 'var(--sand-light)', overflow: 'auto' }}>
        {/* Hero — the promise to families */}
        <section style={{
          color: 'white',
          background: 'linear-gradient(180deg, var(--santa-red) 0%, var(--fire-red-dark) 100%)',
          padding: '1rem 1.5rem 3rem',
          textAlign: 'center',
        }}>
          {/* Returning organisers still get a sign-in path above the fold */}
          <div style={{
            maxWidth: '1100px',
            margin: '0 auto 1.5rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '1rem',
          }}>
            <span style={{ fontWeight: 700 }}>Fire Santa Run</span>
            <a
              href="#for-brigades"
              style={{ color: 'white', fontWeight: 700, fontSize: '0.95rem', textDecoration: 'underline' }}
            >
              For brigades
            </a>
          </div>

          <div style={{ maxWidth: '640px', margin: '0 auto' }}>
            <img
              src="/icon.svg"
              alt="Fire Santa Run logo"
              width={80}
              height={80}
              style={{ filter: 'drop-shadow(0 4px 20px rgba(0, 0, 0, 0.3))', marginBottom: '0.75rem' }}
            />
            <h1 style={{
              fontFamily: 'var(--font-fun)',
              fontSize: 'clamp(2rem, 6vw, 3.25rem)',
              fontWeight: 'normal',
              color: 'white',
              margin: '0 0 0.75rem',
              textShadow: '0 4px 20px rgba(0, 0, 0, 0.3)',
              lineHeight: 1.1,
            }}>
              Follow Santa live this Christmas
            </h1>
            <p style={{
              fontSize: 'clamp(1.1rem, 2.5vw, 1.3rem)',
              fontWeight: 600,
              margin: '0 0 1.75rem',
              lineHeight: 1.45,
            }}>
              When your local fire brigade brings Santa round, watch the truck on the map and know when
              it will reach your street.
            </p>

            <Link
              to="/brigades?near=1"
              style={{
                display: 'block',
                boxSizing: 'border-box',
                width: '100%',
                padding: '1.1rem 1.5rem',
                backgroundColor: 'white',
                color: 'var(--fire-red)',
                borderRadius: '14px',
                fontSize: '1.2rem',
                fontWeight: 800,
                fontFamily: 'var(--font-heading)',
                textDecoration: 'none',
                boxShadow: '0 6px 24px rgba(0, 0, 0, 0.25)',
              }}
            >
              🎅 Find a Santa run near me
            </Link>
            <Link
              to="/demo"
              className="btn btn-secondary-white btn-lg btn-block"
              style={{ marginTop: '0.85rem', justifyContent: 'center', boxSizing: 'border-box' }}
            >
              ▶ Watch a live demo
            </Link>

            {/* Helper text sits on the darker end of the gradient, at body size, for legible white-on-red */}
            <p style={{
              margin: '1.25rem 0 0',
              fontSize: '1rem',
              fontWeight: 600,
              lineHeight: 1.5,
            }}>
              Free for everyone. No app, no account.{' '}
              <Link to="/brigades" style={{ color: 'white', fontWeight: 700, textDecoration: 'underline' }}>
                Browse all brigades
              </Link>
            </p>
          </div>
        </section>

        {/* How it works for families */}
        <section style={{ padding: '3.5rem 1.5rem' }} aria-labelledby="families-heading">
          <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
            <h2 id="families-heading" style={sectionHeading}>How it works</h2>
            <p style={{ ...bodyText, textAlign: 'center', maxWidth: '620px', margin: '0 auto 2rem' }}>
              Three steps, all from your phone.
            </p>
            <ol style={{
              listStyle: 'none',
              padding: 0,
              margin: 0,
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: '1rem',
            }}>
              {FAMILY_STEPS.map((step, i) => (
                <li key={step.title} style={card}>
                  <p style={{ color: 'var(--fire-red)', fontWeight: 800, margin: '0 0 0.25rem' }}>Step {i + 1}</p>
                  <h3 style={cardHeading}>{step.title}</h3>
                  <p style={bodyText}>{step.body}</p>
                </li>
              ))}
            </ol>
            <p style={{ ...bodyText, textAlign: 'center', marginTop: '1.75rem' }}>
              Want to see it first?{' '}
              <Link to="/demo" style={{ color: 'var(--fire-red)', fontWeight: 700, textDecoration: 'underline' }}>
                Watch the live demo
              </Link>
              {' · '}
              <Link to="/help" style={{ color: 'var(--fire-red)', fontWeight: 700, textDecoration: 'underline' }}>
                How to track Santa
              </Link>
            </p>
          </div>
        </section>

        {/* Brigade pitch — second audience */}
        <section
          id="for-brigades"
          style={{ padding: '3.5rem 1.5rem', backgroundColor: 'var(--neutral-50)' }}
          aria-labelledby="brigades-heading"
        >
          <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
            <h2 id="brigades-heading" style={sectionHeading}>Running a Santa run?</h2>
            <p style={{ ...bodyText, textAlign: 'center', maxWidth: '660px', margin: '0 auto 2rem' }}>
              Fire Santa Run is built for fire brigades, fire departments and community groups. Plan the route,
              drive it, and let your whole town follow along.
            </p>
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '1rem',
              marginBottom: '2rem',
            }}>
              {BRIGADE_FEATURES.map((f) => (
                <div key={f.title} style={card}>
                  <h3 style={cardHeading}>{f.title}</h3>
                  <p style={bodyText}>{f.body}</p>
                </div>
              ))}
            </div>

            <div style={{ maxWidth: '420px', margin: '0 auto', textAlign: 'center' }}>
              {isDevMode ? (
                <>
                  <p style={{ ...bodyText, marginBottom: '0.75rem' }}>🛠️ Development Mode Active</p>
                  <button onClick={() => navigate('/dashboard')} className="btn btn-primary btn-block">
                    Go to Dashboard
                  </button>
                </>
              ) : (
                /* One organiser CTA — sign-in and sign-up share the same flow */
                <button onClick={handleLogin} className="btn btn-primary btn-lg btn-block">
                  🚒 Get started — brigade sign in
                </button>
              )}
              <p style={{ ...bodyText, fontSize: '0.95rem', marginTop: '0.75rem' }}>
                New brigades and community groups welcome. Use an official organisation email where possible
                to speed up verification.
              </p>
            </div>
          </div>
        </section>

        {/* Cost — stated plainly, no invented tiers or prices */}
        <section style={{ padding: '3.5rem 1.5rem 4rem' }} aria-labelledby="cost-heading">
          <div style={{ maxWidth: '800px', margin: '0 auto' }}>
            <h2 id="cost-heading" style={sectionHeading}>What it costs</h2>
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: '1rem',
              margin: '1.5rem 0 3rem',
            }}>
              <div style={card}>
                <h3 style={cardHeading}>Families and the public</h3>
                <p style={{ ...bodyText, fontWeight: 700, color: 'var(--fire-red)', marginBottom: '0.4rem' }}>Free</p>
                <p style={bodyText}>Following a Santa run is always free. No account, app or payment.</p>
              </div>
              <div style={card}>
                <h3 style={cardHeading}>Brigades and community groups</h3>
                <p style={{ ...bodyText, fontWeight: 700, color: 'var(--fire-red)', marginBottom: '0.4rem' }}>
                  Free trial until New Year&apos;s
                </p>
                <p style={bodyText}>
                  Unlimited use during the trial. After that, it&apos;s included with a paid Station Kit
                  subscription.
                </p>
              </div>
            </div>

            <h2 style={{ ...sectionHeading, fontSize: '1.5rem' }}>Frequently asked questions</h2>
            <div style={{ display: 'grid', gap: '1rem' }}>
              <div style={card}>
                <h3 style={{ ...cardHeading, fontSize: '1.05rem' }}>Do families need to pay or sign up?</h3>
                <p style={bodyText}>
                  No. Open the tracking link or scan the QR code your brigade shares. There&apos;s nothing to
                  install and no account to create.
                </p>
              </div>
              <div style={card}>
                <h3 style={{ ...cardHeading, fontSize: '1.05rem' }}>What does it cost a brigade?</h3>
                <p style={bodyText}>
                  It&apos;s a free trial until New Year&apos;s, with unlimited use. After that it&apos;s included
                  with a paid Station Kit subscription. You can explore the app and set up your brigade before
                  enabling it; enabling it unlocks route planning and live broadcasting.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer style={{
          backgroundColor: 'var(--neutral-900)',
          color: 'var(--neutral-300)',
          padding: '2rem',
          textAlign: 'center',
        }}>
          <p style={{ margin: 0, fontSize: '0.875rem' }}>
            🎄 Fire Santa Run • Made with ❤️ for the brigades, departments, and community crews who bring Santa to town
          </p>
          <nav aria-label="Legal and help" style={{
            display: 'flex',
            justifyContent: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem 1.25rem',
            margin: '1rem 0 0',
            fontSize: '0.875rem',
          }}>
            <Link to="/brigades" style={{ color: 'var(--neutral-300)', textDecoration: 'underline' }}>Find a brigade</Link>
            <Link to="/help" style={{ color: 'var(--neutral-300)', textDecoration: 'underline' }}>How to track Santa</Link>
            <Link to="/privacy" style={{ color: 'var(--neutral-300)', textDecoration: 'underline' }}>Privacy Policy</Link>
            <Link to="/terms" style={{ color: 'var(--neutral-300)', textDecoration: 'underline' }}>Terms of Use</Link>
          </nav>
          <p style={{ margin: '0.75rem 0 0', fontSize: '0.8125rem' }}>
            © {new Date().getFullYear()} • Spreading Christmas magic, one Santa run at a time
          </p>
        </footer>
      </div>
    </>
  );
}
