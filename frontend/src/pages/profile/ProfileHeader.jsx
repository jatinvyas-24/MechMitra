import { Icon } from './ProfileShared';
import { getInitials, icons } from './ProfileShared';

function ProfileHeader({ user }) {
  const headerStyle = {
    backgroundImage:
      'linear-gradient(rgba(255,255,255,.05) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.05) 1px, transparent 1px)',
    backgroundSize: '28px 28px',
  };

  return (
    <header
      className="relative overflow-hidden bg-[#10261f] px-6 pb-16 pt-9 text-white sm:px-10 sm:pt-12"
      style={headerStyle}
    >
      <div
        className="pointer-events-none absolute -right-16 -top-20 size-64 rounded-full bg-teal-400/20 blur-3xl"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -bottom-24 left-1/3 size-56 rounded-full bg-amber-300/10 blur-3xl"
        aria-hidden="true"
      />

      <div className="relative flex flex-wrap items-center gap-5 sm:gap-7">
        <span className="flex size-24 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-300 to-amber-500 p-1 shadow-lg shadow-black/30 sm:size-28">
          <span className="flex size-full items-center justify-center rounded-full bg-[#10261f] text-3xl font-extrabold text-amber-300 sm:text-4xl">
            {getInitials(user.name)}
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-3xl font-extrabold tracking-tight sm:text-4xl">
            {user.name}
          </h1>
          <p className="mt-1 truncate text-sm text-emerald-100/90 sm:text-base">
            {user.email}
          </p>
          <span
            className={`mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
              user.emailVerified
                ? 'bg-emerald-400/15 text-emerald-200 ring-1 ring-emerald-300/30'
                : 'bg-amber-400/15 text-amber-200 ring-1 ring-amber-300/30'
            }`}
          >
            <Icon
              path={user.emailVerified ? icons.check : icons.alert}
              className="size-3.5"
            />
            {user.emailVerified ? 'Email verified' : 'Email not verified'}
          </span>
        </div>
      </div>
    </header>
  );
}


export default ProfileHeader;

