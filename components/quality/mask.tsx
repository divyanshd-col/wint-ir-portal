import React from 'react';

import { SECRET_RE, maskLabel } from '../../lib/mask-secrets';

export { maskText } from '../../lib/mask-secrets';

export function renderMasked(t: string): React.ReactNode[] {
  return t.split(SECRET_RE).map((part, i) => (i % 2 ? <span key={i} className="eval-mask">{maskLabel(part)}</span> : part));
}
