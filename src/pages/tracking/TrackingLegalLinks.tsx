import { Link } from 'react-router-dom';

/** Privacy and Terms: small text, but each link is a 44px-tall tap target. */
export function TrackingLegalLinks({ color }: { color: string }) {
  const style = {
    color,
    textDecoration: 'none',
    fontWeight: 500,
    minHeight: '44px',
    padding: '0 0.75rem',
    display: 'inline-flex',
    alignItems: 'center',
  } as const;
  return (
    <>
      <Link to="/privacy" style={style}>Privacy</Link>
      <Link to="/terms" style={style}>Terms</Link>
    </>
  );
}
