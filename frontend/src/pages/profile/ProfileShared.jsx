export const icons = {
  calendar: (
    <>
      <rect x="3" y="4.5" width="18" height="16" rx="3" />
      <path d="M3 9.5h18M8 3v3M16 3v3" />
    </>
  ),
  shield: (
    <path d="M12 3 4.5 6v5.5c0 4.5 3.1 8 7.5 9.5 4.4-1.5 7.5-5 7.5-9.5V6L12 3Zm-3 9 2.2 2.2L15.5 10" />
  ),
  phone: (
    <path d="M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 5.5 5.5l1.5-2 4 1.5v3a2 2 0 0 1-2 2A15.5 15.5 0 0 1 4.5 5.5a2 2 0 0 1 2-2Z" />
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10" rx="3" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </>
  ),
  logout: (
    <path d="M10 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2H10M15 8l4 4-4 4M19 12H9.5" />
  ),
  trash: (
    <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-12M10 11v5M14 11v5" />
  ),
  warn: (
    <path d="M12 4 2.8 19.5h18.4L12 4Zm0 5.5v4.5m0 3v.01" />
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5m0 3v.01" />
    </>
  ),
};

export const inputClass =
  'mt-2 h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-teal-600 focus:ring-4 focus:ring-teal-100';

export function getInitials(name = '') {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

export function formatDate(value) {
  if (!value) return 'Not available';

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not available';

  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

export function Icon({ path, className = 'size-5' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {path}
    </svg>
  );
}

export function Feedback({ feedback }) {
  if (!feedback) return null;

  const isError = feedback.type === 'error';

  return (
    <p
      role={isError ? 'alert' : 'status'}
      className={`mt-3 flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-semibold ${
        isError
          ? 'border-rose-200 bg-rose-50 text-rose-800'
          : 'border-emerald-200 bg-emerald-50 text-emerald-800'
      }`}
    >
      <Icon
        path={isError ? icons.alert : icons.check}
        className="mt-0.5 size-4 shrink-0"
      />
      <span>{feedback.message}</span>
    </p>
  );
}

export function InfoTile({ icon, className = '', children }) {
  return (
    <div
      className={`rounded-2xl border border-slate-200 bg-white p-5 transition hover:border-teal-200 hover:shadow-md hover:shadow-teal-900/5 ${className}`}
    >
      <div className="flex items-start gap-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
          <Icon path={icon} />
        </span>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}

export function SettingRow({ icon, title, description, tone = 'default', children }) {
  const isDanger = tone === 'danger';
  const iconColor = isDanger
    ? 'bg-rose-100 text-rose-700'
    : 'bg-slate-100 text-slate-600';

  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-4">
        <span
          className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${iconColor}`}
        >
          <Icon path={icon} />
        </span>
        <div>
          <h4 className={`font-bold ${isDanger ? 'text-rose-700' : 'text-slate-900'}`}>
            {title}
          </h4>
          <p className="mt-0.5 text-sm text-slate-600">{description}</p>
        </div>
      </div>
      {children}
    </div>
  );
}
