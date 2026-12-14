import { useState } from 'react';
import { Feedback, Icon, SettingRow } from './ProfileShared';
import { icons, inputClass } from './ProfileShared';

function PasswordSettings({ authenticatedRequest, logout, navigate }) {
  const [isOpen, setIsOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [fields, setFields] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [feedback, setFeedback] = useState(null);

  function updateField(field, value) {
    setFields((current) => ({ ...current, [field]: value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFeedback(null);

    if (fields.newPassword !== fields.confirmPassword) {
      setFeedback({ type: 'error', message: 'The new passwords do not match.' });
      return;
    }

    setIsSaving(true);
    try {
      const result = await authenticatedRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: fields.currentPassword,
          newPassword: fields.newPassword,
        }),
      });
      await logout().catch(() => {});
      navigate('/login', { replace: true, state: { notice: result.message } });
    } catch (error) {
      setFeedback({ type: 'error', message: error.message });
    } finally {
      setIsSaving(false);
    }
  }

  function toggleForm() {
    setFeedback(null);
    setIsOpen((open) => !open);
  }

  return (
    <div className="py-5">
      <SettingRow
        icon={icons.lock}
        title="Change password"
        description="Update the password used to sign in."
      >
        <button
          type="button"
          onClick={toggleForm}
          aria-expanded={isOpen}
          className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-[#10261f] transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-slate-100"
        >
          {isOpen ? 'Cancel' : 'Change password'}
        </button>
      </SettingRow>

      {isOpen && (
        <form
          className="mt-5 grid gap-4 rounded-2xl bg-slate-50 p-5 ring-1 ring-slate-100 sm:grid-cols-2"
          onSubmit={handleSubmit}
        >
          <label className="block sm:col-span-2">
            <span className="text-sm font-semibold text-slate-700">
              Current password
            </span>
            <input
              type="password"
              autoComplete="current-password"
              minLength={8}
              maxLength={72}
              required
              value={fields.currentPassword}
              onChange={(event) => updateField('currentPassword', event.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="text-sm font-semibold text-slate-700">
              New password
            </span>
            <input
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              required
              value={fields.newPassword}
              onChange={(event) => updateField('newPassword', event.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="text-sm font-semibold text-slate-700">
              Confirm new password
            </span>
            <input
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              required
              value={fields.confirmPassword}
              onChange={(event) =>
                updateField('confirmPassword', event.target.value)
              }
              className={inputClass}
            />
          </label>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-xl bg-amber-400 px-5 py-3 text-sm font-extrabold text-slate-950 shadow-sm transition hover:bg-amber-500 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-amber-200 disabled:opacity-60"
            >
              {isSaving ? 'Updating password...' : 'Update password'}
            </button>
            <Feedback feedback={feedback} />
          </div>
        </form>
      )}
    </div>
  );
}

export function SecuritySettings({ authenticatedRequest, logout, navigate }) {
  async function handleLogout() {
    try {
      await logout();
    } catch {
      // The auth provider clears the local session if the API is unavailable.
    }
    navigate('/login', { replace: true });
  }

  return (
    <section aria-labelledby="security-settings-title" className="mt-10">
      <h2 id="security-settings-title" className="text-xl font-extrabold text-[#142139]">
        Security and account
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        Keep your account safe and manage your session.
      </p>

      <div className="mt-5 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white px-5">
        <PasswordSettings
          authenticatedRequest={authenticatedRequest}
          logout={logout}
          navigate={navigate}
        />
        <div className="py-5">
          <SettingRow
            icon={icons.logout}
            title="Logout"
            description="Sign out of this device."
          >
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-slate-100"
            >
              Log out
            </button>
          </SettingRow>
        </div>
      </div>
    </section>
  );
}

export function DeleteAccount({ authenticatedRequest, logout, navigate }) {
  const [isOpen, setIsOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setFeedback(null);

    if (confirmation.trim() !== 'DELETE') {
      setFeedback({
        type: 'error',
        message: 'Type DELETE to confirm account removal.',
      });
      return;
    }

    setIsDeleting(true);
    try {
      await authenticatedRequest('/api/auth/account', {
        method: 'DELETE',
        body: JSON.stringify({ password, confirmDelete: true }),
      });
      await logout().catch(() => {});
      navigate('/login', {
        replace: true,
        state: { notice: 'Your account has been deleted.' },
      });
    } catch (error) {
      setFeedback({ type: 'error', message: error.message });
    } finally {
      setIsDeleting(false);
    }
  }

  function openDialog() {
    setFeedback(null);
    setIsOpen(true);
  }

  function closeDialog() {
    setIsOpen(false);
    setPassword('');
    setConfirmation('');
  }

  return (
    <>
      <div className="mt-6 rounded-2xl border border-rose-200 bg-rose-50/60 p-5">
        <SettingRow
          icon={icons.trash}
          tone="danger"
          title="Delete account"
          description="Permanently delete your account and sign-in sessions."
        >
          <button
            type="button"
            onClick={openDialog}
            className="rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-bold text-rose-700 transition hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-rose-100"
          >
            Delete account
          </button>
        </SettingRow>
      </div>

      {isOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          role="presentation"
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
            className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl sm:p-8"
          >
            <span className="flex size-12 items-center justify-center rounded-2xl bg-rose-100 text-rose-600">
              <Icon path={icons.warn} className="size-6" />
            </span>
            <h2
              id="delete-account-title"
              className="mt-4 text-xl font-extrabold text-slate-900"
            >
              Delete your account?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              This permanently removes your account information and active refresh
              sessions. This action cannot be undone.
            </p>
            <form className="mt-5 space-y-4" onSubmit={handleSubmit}>
              <label className="block">
                <span className="text-sm font-semibold text-slate-700">
                  Current password
                </span>
                <input
                  type="password"
                  autoComplete="current-password"
                  minLength={8}
                  maxLength={72}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="mt-2 h-11 w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none transition focus:border-rose-500 focus:ring-4 focus:ring-rose-100"
                />
              </label>
              <label className="block">
                <span className="text-sm font-semibold text-slate-700">
                  Type DELETE to confirm
                </span>
                <input
                  type="text"
                  autoComplete="off"
                  required
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  className="mt-2 h-11 w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none transition focus:border-rose-500 focus:ring-4 focus:ring-rose-100"
                />
              </label>
              <Feedback feedback={feedback} />
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={closeDialog}
                  className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isDeleting || confirmation.trim() !== 'DELETE'}
                  className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isDeleting ? 'Deleting...' : 'Delete account'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  );
}


