import { useCallback, useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import logo from "../assets/mechmitra-logo.jpeg";
import { useAuth } from "../auth/useAuth";

const mainNavItems = [["Home", "/"], ["About", "/about"], ["Features", "/features"], ["Contact", "/contact"]];
const guestNavItems = [...mainNavItems, ["Mechanic Login", "/mechanic/login"]];

function getAvailableDropdownWidth(button) {
  if (!button) return 480;

  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const availableWidth = viewportWidth - button.getBoundingClientRect().left - 24;
  return Math.max(0, Math.min(480, availableWidth));
}

function getInitials(name = "") {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

function Navbar() {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [dropdownWidth, setDropdownWidth] = useState(480);
  const [notificationState, setNotificationState] = useState({ userId: null, count: 0 });
  const { user, accessToken, logout, isRestoring, authenticatedRequest } = useAuth();
  const navItems = !user && !isRestoring ? guestNavItems : mainNavItems;
  const profileMenuRef = useRef(null);
  const profileButtonRef = useRef(null);
  const userId = user?.id;
  const notificationCount = notificationState.userId === userId
    ? notificationState.count
    : 0;

  function closeMenu() {
    setIsMenuOpen(false);
    setIsProfileOpen(false);
  }

  const refreshNotificationCount = useCallback(async () => {
    if (!userId || !accessToken) return;

    try {
      const result = await authenticatedRequest('/api/notifications/unread-count');
      const count = Number.isFinite(result.count) ? Math.max(0, result.count) : 0;
      setNotificationState({ userId, count });
    } catch {
      // Keep the last count if the notification service is temporarily unavailable.
    }
  }, [accessToken, authenticatedRequest, userId]);

  useEffect(() => {
    if (!userId || !accessToken) return undefined;

    refreshNotificationCount();
    const intervalId = window.setInterval(refreshNotificationCount, 30000);
    window.addEventListener("focus", refreshNotificationCount);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshNotificationCount);
    };
  }, [accessToken, refreshNotificationCount, userId]);

  useEffect(() => {
    if (isProfileOpen) refreshNotificationCount();
  }, [isProfileOpen, refreshNotificationCount]);

  useEffect(() => {
    if (!isProfileOpen) return undefined;

    function closeOnOutsideClick(event) {
      if (!profileMenuRef.current?.contains(event.target)) {
        setIsProfileOpen(false);
      }
    }

    function closeOnEscape(event) {
      if (event.key === "Escape") {
        setIsProfileOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isProfileOpen]);

  useEffect(() => {
    if (!isProfileOpen) return undefined;

    function resizeDropdown() {
      setDropdownWidth(getAvailableDropdownWidth(profileButtonRef.current));
    }

    window.addEventListener("resize", resizeDropdown);
    return () => window.removeEventListener("resize", resizeDropdown);
  }, [isProfileOpen]);

  async function handleLogout() {
    setIsProfileOpen(false);
    closeMenu();
    try {
      await logout();
    } catch {
      // The auth provider clears the local session even if the API is unreachable.
    }
  }

  return (
    <header className="relative z-50 border-b border-slate-200 bg-white">
      <div className="mx-auto flex min-h-[70px] max-w-[1440px] items-center gap-3 px-4 sm:min-h-[84px] sm:px-7 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:px-[8vw]">
        <NavLink
          className="inline-flex min-w-0 shrink-0 items-center gap-2.5 text-[18px] font-extrabold text-slate-900 sm:text-[22px]"
          to="/"
          aria-label="MechMitra home"
          onClick={closeMenu}
        >
          <span className="block size-10 shrink-0 overflow-hidden rounded-lg bg-white" aria-hidden="true">
            <img
              src={logo}
              alt=""
              width="60"
              height="60"
              className="block size-full max-w-none object-cover"
            />
          </span>
          <span className="truncate">MechMitra</span>
        </NavLink>

        <nav className="hidden h-full items-center justify-center gap-8 text-sm font-semibold lg:col-start-2 lg:flex xl:gap-12" aria-label="Primary navigation">
          {navItems.map(([label, to]) => (
            <NavLink key={label} to={to} end={to === "/"} className={({ isActive }) => `group flex h-full items-center ${isActive ? "text-cyan-700" : "hover:text-cyan-700"}`}>
              {({ isActive }) => <span className={`border-b-[3px] pb-1.5 ${isActive ? "border-cyan-600" : "border-transparent group-hover:border-cyan-600"}`}>{label}</span>}
            </NavLink>
          ))}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-2 lg:col-start-3 lg:justify-self-end">
          {!isRestoring && (user ? (
            <div className="relative" ref={profileMenuRef}>
              <button
                ref={profileButtonRef}
                type="button"
                className="inline-flex min-h-14 items-center gap-3 rounded-2xl bg-white px-3 text-[#103a5a] transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-cyan-100"
                aria-label={`Open profile menu for ${user.name}`}
                aria-controls="profile-dropdown"
                aria-expanded={isProfileOpen}
                onClick={() => {
                  if (!isProfileOpen) {
                    setDropdownWidth(getAvailableDropdownWidth(profileButtonRef.current));
                  }
                  setIsProfileOpen((current) => !current);
                }}
              >
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full border border-sky-200 bg-sky-50 text-sm font-bold text-sky-800">
                  {getInitials(user.name)}
                </span>
                <span className="hidden max-w-36 truncate text-base font-medium text-slate-900 sm:inline">
                  {user.name}
                </span>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 20 20"
                  fill="none"
                  className={`size-4 transition-transform ${isProfileOpen ? "rotate-180" : ""}`}
                >
                  <path d="m5 7.5 5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>

              {isProfileOpen && (
                <div
                  id="profile-dropdown"
                  className="absolute left-0 top-full z-50 mt-3 max-w-[calc(100vw-2rem)] overflow-hidden rounded-3xl border border-slate-200 bg-white p-4 shadow-xl sm:p-5"
                  role="region"
                  aria-label="Profile menu"
                  style={{ width: `${dropdownWidth}px` }}
                >
                  <div className="flex items-start gap-3 px-1 py-1">
                    <span className="flex size-12 shrink-0 items-center justify-center rounded-full border border-sky-200 bg-sky-50 text-base font-bold text-sky-800">
                      {getInitials(user.name)}
                    </span>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <p className="truncate text-base font-bold text-slate-900">{user.name}</p>
                      <p className="mt-0.5 truncate text-sm text-slate-600">{user.email}</p>
                    </div>
                  </div>

                  <div className="my-4 border-t border-slate-200" />

                  <div className="space-y-1" aria-label="Profile options">
                    <NavLink
                      to="/profile"
                      role="menuitem"
                      onClick={closeMenu}
                      className="flex items-center gap-3 rounded-lg px-2 py-2.5 text-[15px] font-medium text-slate-800 transition hover:bg-slate-50"
                    >
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="size-5 text-slate-600">
                        <circle cx="12" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.7" />
                        <path d="M5 20c.6-3.4 3.1-5.1 7-5.1s6.4 1.7 7 5.1" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                      </svg>
                      My Profile
                    </NavLink>
                    <div className="flex items-center gap-3 rounded-lg px-2 py-2.5 text-[15px] font-medium text-slate-800">
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="size-5 text-slate-600">
                        <path d="M10 3h4l.5 2.2 1.8 1.1 2.1-.7 2 3.5-1.6 1.6v2.1l1.6 1.6-2 3.5-2.1-.7-1.8 1.1L14 21h-4l-.5-2.2-1.8-1.1-2.1.7-2-3.5 1.6-1.6v-2.1L3.6 9.6l2-3.5 2.1.7 1.8-1.1L10 3Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                        <circle cx="12" cy="12" r="2.5" stroke="currentColor" strokeWidth="1.5" />
                      </svg>
                      Account Settings
                    </div>
                    <div className="flex items-center gap-3 rounded-lg px-2 py-2.5 text-[15px] font-medium text-slate-800">
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="size-5 text-slate-600">
                        <path d="M18 9a6 6 0 0 0-12 0c0 7-2.5 7-2.5 9h17C20.5 16 18 16 18 9ZM10 21h4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span className="flex-1">Notifications</span>
                      {notificationCount > 0 && (
                        <span
                          className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700"
                          aria-label={`${notificationCount} unread notifications`}
                        >
                          {notificationCount > 99 ? "99+" : notificationCount}
                        </span>
                      )}
                    </div>
                    <NavLink
                      to="/contact"
                      role="menuitem"
                      onClick={closeMenu}
                      className="flex items-center gap-3 rounded-lg px-2 py-2.5 text-[15px] font-medium text-slate-800 transition hover:bg-slate-50"
                    >
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="size-5 text-slate-600">
                        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
                        <path d="M9.8 9a2.3 2.3 0 1 1 3.9 1.7c-1.1 1-1.7 1.2-1.7 2.8M12 17.2v.1" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                      </svg>
                      Help &amp; Support
                    </NavLink>
                  </div>

                  <div className="my-4 border-t border-slate-200" />

                  <button
                    type="button"
                    className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left text-[15px] font-medium text-rose-600 transition hover:bg-rose-50"
                    role="menuitem"
                    onClick={handleLogout}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="size-5">
                      <path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M14 8l4 4-4 4M8 12h10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    Log out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <NavLink
              className="hidden min-h-11 shrink-0 items-center rounded-lg bg-[#103a5a] px-4 text-sm font-bold text-white hover:bg-[#0a2d48] sm:inline-flex"
              to="/login"
              onClick={closeMenu}
            >
              Login / Sign Up
            </NavLink>
          ))}

          <button
            type="button"
            className="inline-flex size-11 flex-col items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-[#103a5a] shadow-sm transition hover:bg-slate-50 lg:hidden"
            aria-label="Toggle navigation menu"
            aria-controls="mobile-navigation"
            aria-expanded={isMenuOpen}
            onClick={() => setIsMenuOpen((current) => !current)}
          >
            <span className={`h-0.5 w-5 rounded-full bg-current transition ${isMenuOpen ? "translate-y-2 rotate-45" : ""}`} />
            <span className={`h-0.5 w-5 rounded-full bg-current transition ${isMenuOpen ? "opacity-0" : ""}`} />
            <span className={`h-0.5 w-5 rounded-full bg-current transition ${isMenuOpen ? "-translate-y-2 -rotate-45" : ""}`} />
          </button>
        </div>
      </div>

      <nav
        id="mobile-navigation"
        className={`${isMenuOpen ? "grid" : "hidden"} gap-2 border-t border-slate-200 bg-white px-4 py-4 shadow-sm sm:px-7 lg:hidden`}
        aria-label="Mobile navigation"
      >
        {navItems.map(([label, to]) => (
          <NavLink
            key={label}
            to={to}
            end={to === "/"}
            onClick={closeMenu}
            className={({ isActive }) =>
              `rounded-lg px-4 py-3 text-sm font-bold transition ${isActive ? "bg-cyan-50 text-cyan-700" : "text-slate-700 hover:bg-slate-50 hover:text-cyan-700"}`
            }
          >
            {label}
          </NavLink>
        ))}
        {!user && !isRestoring && (
          <NavLink
            to="/login"
            onClick={closeMenu}
            className="rounded-lg bg-[#103a5a] px-4 py-3 text-center text-sm font-extrabold text-white transition hover:bg-[#0a2d48] sm:hidden"
          >
            Login / Sign Up
          </NavLink>
        )}
      </nav>
    </header>
  );
}

export default Navbar;
