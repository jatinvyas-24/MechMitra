import { useState } from 'react';
import { Feedback, formatDate, icons, InfoTile } from './ProfileShared';
import { useEffect } from 'react';

function MobileNumberTile({ user, authenticatedRequest, updateUser }) {
  const [mobileNumber, setMobileNumber] = useState(user.mobileNumber || '');
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    setMobileNumber(user.mobileNumber || '');
  }, [user.mobileNumber]);

  async function handleSave(event) {
    event.preventDefault();
    setFeedback(null);
    setIsSaving(true);

    try {
      const result = await authenticatedRequest('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ mobileNumber }),
      });

      updateUser(result.user);
      setMobileNumber(result.user.mobileNumber || '');
      setIsEditing(false);
      setFeedback({ type: 'success', message: 'Mobile number updated.' });
    } catch (error) {
      setFeedback({ type: 'error', message: error.message });
    } finally {
      setIsSaving(false);
    }
  }

  function handleCancel() {
    setIsEditing(false);
    setMobileNumber(user.mobileNumber || '');
  }

  return (
    <InfoTile icon={icons.phone} className="sm:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <dt className="text-sm font-semibold text-slate-500">Mobile number</dt>
          {!isEditing && (
            <dd
              className={`mt-1 break-words text-base font-bold ${
                user.mobileNumber ? 'text-slate-900' : 'text-slate-400'
              }`}
            >
              {user.mobileNumber || 'Not added'}
            </dd>
          )}
        </div>
        {!isEditing && (
          <button
            type="button"
            onClick={() => {
              setMobileNumber(user.mobileNumber || '');
              setFeedback(null);
              setIsEditing(true);
            }}
            className="rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-1.5 text-sm font-bold text-teal-800 transition hover:bg-teal-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-100"
          >
            {user.mobileNumber ? 'Update' : 'Add mobile number'}
          </button>
        )}
      </div>

      {isEditing && (
        <form
          className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center"
          onSubmit={handleSave}
        >
          <input
            type="tel"
            autoComplete="tel"
            value={mobileNumber}
            onChange={(event) => setMobileNumber(event.target.value)}
            maxLength={30}
            placeholder="Enter mobile number"
            aria-label="Mobile number"
            className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-sm outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-100"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-xl bg-[#10261f] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#1a3b31] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-200 disabled:opacity-60"
            >
              {isSaving ? 'Saving...' : 'Save'}
            </button>
            <button
              type="button"
              onClick={handleCancel}
              className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-slate-100"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <Feedback feedback={feedback} />
    </InfoTile>
  );
}

function AccountInformation({ user, authenticatedRequest, updateUser }) {
  return (
    <section aria-labelledby="account-information-title">
      <div>
        <h2
          id="account-information-title"
          className="text-xl font-extrabold text-[#142139]"
        >
          Account information
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Manage your MechMitra account details.
        </p>
      </div>

      <dl className="mt-6 grid gap-4 sm:grid-cols-2">
        <InfoTile icon={icons.calendar}>
          <dt className="text-sm font-semibold text-slate-500">Account created</dt>
          <dd className="mt-1 text-base font-bold text-slate-900">
            {formatDate(user.createdAt)}
          </dd>
        </InfoTile>

        <InfoTile icon={icons.shield}>
          <dt className="text-sm font-semibold text-slate-500">
            Email verification
          </dt>
          <dd className="mt-1.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold ${
                user.emailVerified
                  ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                  : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
              }`}
            >
              <span
                className={`size-2 rounded-full ${
                  user.emailVerified ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
                aria-hidden="true"
              />
              {user.emailVerified ? 'Verified' : 'Not verified'}
            </span>
          </dd>
        </InfoTile>

        <MobileNumberTile
          user={user}
          authenticatedRequest={authenticatedRequest}
          updateUser={updateUser}
        />
      </dl>
    </section>
  );
}


export default AccountInformation;

