import { Link, Navigate, useNavigate } from 'react-router-dom';
import Footer from '../components/Footer';
import Navbar from '../components/Navbar';
import { useAuth } from '../auth/useAuth';
import AccountInformation from './profile/AccountInformation';
import ProfileHeader from './profile/ProfileHeader';
import { DeleteAccount, SecuritySettings } from './profile/SecuritySettings';

function LoadingProfile() {
  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <Navbar />
      <div className="mx-auto flex max-w-5xl items-center justify-center gap-3 px-4 py-20 text-sm font-semibold text-slate-600 sm:px-7">
        <span
          className="size-5 animate-spin rounded-full border-2 border-teal-600 border-t-transparent"
          aria-hidden="true"
        />
        Loading your profile...
      </div>
      <Footer />
    </main>
  );
}

function MyProfile() {
  const { user, isRestoring, authenticatedRequest, updateUser, logout } = useAuth();
  const navigate = useNavigate();

  if (isRestoring) return <LoadingProfile />;

  if (!user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ notice: 'Log in to view your profile.' }}
      />
    );
  }

  return (
    <main className="min-h-screen bg-slate-100 text-slate-900">
      <Navbar />

      <section className="px-4 py-8 sm:px-7 sm:py-12">
        <div className="mx-auto max-w-5xl">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg text-sm font-bold text-teal-700 transition hover:text-teal-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-100"
          >
            <span aria-hidden="true">&larr;</span> Back to home
          </Link>

          <article className="mt-5 overflow-hidden rounded-[28px] bg-white shadow-xl shadow-slate-900/10 ring-1 ring-slate-200">
            <ProfileHeader user={user} />

            <div className="relative -mt-8 rounded-t-[28px] bg-white px-6 pb-8 pt-8 sm:px-10 sm:pb-10">
              <AccountInformation
                user={user}
                authenticatedRequest={authenticatedRequest}
                updateUser={updateUser}
              />
              <SecuritySettings
                authenticatedRequest={authenticatedRequest}
                logout={logout}
                navigate={navigate}
              />
              <DeleteAccount
                authenticatedRequest={authenticatedRequest}
                logout={logout}
                navigate={navigate}
              />
            </div>
          </article>
        </div>
      </section>

      <Footer />
    </main>
  );
}

export default MyProfile;

