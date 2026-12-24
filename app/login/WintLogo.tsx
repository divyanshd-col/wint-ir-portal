import './wint-logo.css';

/** The animated Wint logo: bars and letters rise, a line loops into the crossbar of the "t", the bars tip into the mark. Plays once, CSS only. */
export default function WintLogo() {
  return (
    <div className="wint-logo" role="img" aria-label="Wint">
      <div className="wint-rise">
        {['b1', 'b2', 'b3'].map(b => <span key={b} className={`wint-bar ${b}`} />)}
        {['w', 'i', 'n', 't'].map(l => <span key={l} className={`wint-letter ${l}`} />)}
      </div>
      <span className="wint-letter cross" />
      <svg viewBox="0 0 480 113" aria-hidden="true">
        <path pathLength={1000} d="M38 124H440C500 124 548 88 548 38C548 -12 512 -42 470 -42C425 -42 398 -18 402 6C406 28 425 37 456 37H477" />
      </svg>
    </div>
  );
}
