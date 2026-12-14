import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/useAuth";
import { getInitials, Icon, icons } from "../pages/profile/ProfileShared";
import { input, panel, primary, secondary, timeLabel } from "./repairUtils";

export default function RepairConversation({ job, repairs, asMechanic = false }) {
  const { authenticatedRequest } = useAuth();
  const [photos, setPhotos] = useState(null);
  const [photoError, setPhotoError] = useState("");
  const [draft, setDraft] = useState("");
  const list = useRef(null);
  const person = asMechanic ? job.customer : job.mechanic;
  const role = asMechanic ? "mechanic" : "customer";
  const messages = job.messages || [];
  const lastMessage = messages.at(-1)?._id;
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [lastMessage]);

  async function send(event) {
    event.preventDefault();
    if (!draft.trim()) return;
    if (await repairs.run("/" + job._id + "/message", { text: draft })) setDraft("");
  }

  async function loadPhotos() {
    try {
      const result = await authenticatedRequest("/api/repairs/" + job._id + "/photos");
      setPhotos(result.photos);
      setPhotoError("");
    } catch (error) {
      setPhotoError(error.message);
    }
  }

  return (
    <section className={panel}>
      <h2 className="text-lg font-bold">{asMechanic ? "Customer details" : "Your mechanic"}</h2>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-cyan-50 font-bold text-cyan-800">
          {getInitials(person?.name)}
        </span>
        <div className="min-w-0 flex-1 break-words">
          <p className="font-bold">{person?.name || "Account unavailable"}</p>
          <p className="text-sm text-slate-600">{person?.mobileNumber || "Chat only"}</p>
        </div>
        {person?.mobileNumber && (
          <a href={"tel:" + person.mobileNumber.replace(/[^+0-9]/g, "")} className={secondary}>
            <Icon path={icons.phone} className="size-4" />Call
          </a>
        )}
      </div>
      {job.photoCount > 0 && (
        <div className="mt-4">
          {photos ? photos.map((src, index) => (
            <img key={index} src={src} alt={"Repair photo " + (index + 1)} className="mb-2 max-h-72 w-full rounded-lg bg-slate-50 object-contain" />
          )) : <button onClick={loadPhotos} className="text-sm font-bold text-cyan-800">View repair photos ({job.photoCount})</button>}
          {photoError && <p role="alert" className="text-sm text-rose-700">{photoError}</p>}
        </div>
      )}
      <h3 className="mt-5 border-t border-slate-100 pt-5 font-bold">Chat</h3>
      <div ref={list} role="log" aria-label="Repair messages" className="mt-3 max-h-72 space-y-2 overflow-y-auto">
        {!messages.length && <p className="pb-3 text-sm text-slate-500">Send a message to coordinate the repair.</p>}
        {messages.map(({ _id, from, text, sentAt }) => (
          <div key={_id} className={`w-fit max-w-[90%] rounded-xl px-3 py-2 text-sm ${from === role ? "ml-auto bg-[#103a5a] text-white" : "bg-slate-100"}`}>
            <p className="whitespace-pre-wrap break-words">{text}</p>
            <time className="block text-right text-[11px] opacity-80">{timeLabel(sentAt)}</time>
          </div>
        ))}
      </div>
      <form className="mt-3 flex items-center gap-2" onSubmit={send}>
        <input aria-label="Message" placeholder="Write a message…" className={input} maxLength={1000}
          disabled={repairs.busy} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button className={primary} disabled={!draft.trim() || repairs.busy}>Send</button>
      </form>
    </section>
  );
}
