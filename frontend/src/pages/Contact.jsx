import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/useAuth";
import InfoPage, { InfoIcon, InfoLink, PageWidth, SectionLabel } from "../components/InfoPage";
import envelope from "../assets/contact-envelope.png";

const contactEmail = import.meta.env.VITE_CONTACT_EMAIL?.trim() || "";
const topics = [
  { id: "customer", label: "Customer support", hint: "What were you trying to do? Tell us where you got stuck." },
  { id: "mechanic", label: "Mechanic partnership", hint: "Tell us your service area, the vehicles you work on and the repairs you offer." },
  { id: "business", label: "Business enquiry", hint: "Tell us about your organisation and how you’d like to work together." },
  { id: "feedback", label: "Feedback", hint: "What worked well? What could we improve?" },
];

const questions = [
  {
    title: "Where do I start a repair request?",
    answer: <>Open the <InfoLink to="/request">repair request form</InfoLink>, choose Bike or Car and describe what happened. You can add photos and check your location before you finish.</>,
  },
  {
    title: "What if the location looks wrong?",
    answer: "Use View on Google Maps to check the pin. If it’s off, make sure location access is enabled and select Refresh Location. Add a nearby landmark in the problem description.",
  },
  {
    title: "How can I partner with MechMitra?",
    answer: "Choose Mechanic partnership in the form above. Include your workshop name, the areas you cover and the types of roadside repair you handle.",
  },
  {
    title: "How do I get back into my account?",
    answer: <>Use <InfoLink to="/forgot-password">Forgot password</InfoLink> to request a verification code at your registered email address. Keep your code and password private.</>,
  },
];

const fieldStyle = "mt-2 block w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base font-normal text-slate-900 outline-none transition placeholder:text-slate-500 focus:border-cyan-600 focus:ring-4 focus:ring-cyan-100 sm:text-sm";

function ContactForm() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const topic = topics.find((item) => item.id === params.get("topic")) || topics[0];
  const [notice, setNotice] = useState("");

  async function prepareMessage(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = fields.get("name").trim();
    const phone = fields.get("phone").trim();
    const message = fields.get("message").trim();
    if (!name || !message) {
      setNotice("Please enter your name and a message.");
      form.elements.namedItem(!name ? "name" : "message").focus();
      return;
    }

    const subject = `MechMitra – ${topic.label}`;
    const body = [message, "", name, fields.get("email").trim(), phone].join("\r\n").trim();
    if (event.nativeEvent.submitter?.value === "copy") {
      try {
        await navigator.clipboard.writeText(`${subject}\r\n\r\n${body}`);
        setNotice("Message copied. You can paste it into your email app.");
      } catch {
        setNotice("Copying is unavailable. Select the text in the form to copy it manually.");
      }
      return;
    }

    window.location.href = `mailto:${contactEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    setNotice("Review and send the draft in your email app. If it didn’t open, use Copy message.");
  }

  return (
    <form onSubmit={prepareMessage} onChange={() => setNotice("")}
      className="min-w-0 space-y-5 rounded-3xl border border-slate-200 bg-white p-5 text-sm font-bold shadow-[0_12px_40px_rgba(16,58,90,0.06)] sm:p-8">
      <h2 className="text-2xl font-extrabold tracking-tight">Write to us</h2>
      <label className="block">
        What’s this about?
        <span className="relative block">
          <select
            name="contactType" className={`${fieldStyle} h-12 cursor-pointer appearance-none pr-10`}
            value={topic.id} onChange={(event) => setParams({ topic: event.target.value }, { replace: true })}
          >
            {topics.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
          <InfoIcon name="down" className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
        </span>
      </label>
      <div className="grid gap-5 sm:grid-cols-2">
        <label>
          Full name
          <input type="text" name="name" autoComplete="name" required maxLength={100}
            defaultValue={user?.name} placeholder="Your name" className={`${fieldStyle} h-12`} />
        </label>
        <label>
          Phone <span className="font-normal text-slate-500">(optional)</span>
          <input type="tel" name="phone" autoComplete="tel" maxLength={30}
            defaultValue={user?.mobileNumber} placeholder="Your phone number" className={`${fieldStyle} h-12`} />
        </label>
      </div>
      <label className="block">
        Email address
        <input type="email" name="email" autoComplete="email" required maxLength={254}
          defaultValue={user?.email} placeholder="you@example.com" className={`${fieldStyle} h-12`} />
      </label>
      <label className="block">
        Message
        <textarea name="message" required rows={4} maxLength={1000} placeholder={topic.hint}
          className={`${fieldStyle} min-h-28 resize-y py-3 leading-6`} />
      </label>
      <div className="flex flex-col items-stretch gap-x-6 gap-y-2 sm:flex-row sm:items-center">
        <button type="submit" value="email" className="inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2.5 rounded-xl bg-amber-400 px-4 font-extrabold text-slate-950 transition-colors hover:bg-amber-500 focus-visible:outline-offset-4">
          <InfoIcon name="mail" /> Open email draft
        </button>
        <button type="submit" value="copy" className="min-h-11 cursor-pointer text-cyan-700 hover:underline">
          Copy message
        </button>
      </div>
      <p role="status" className="text-[13px] font-normal leading-5 text-slate-600">
        {notice || (contactEmail
          ? `Review your email to ${contactEmail} before sending.`
          : "Your email app will open a draft. Add the recipient and review it before sending.")}
      </p>
    </form>
  );
}

export default function Contact() {
  return (
    <InfoPage>
      <section className="bg-[#f3f7fb]">
        <PageWidth className="grid items-center gap-8 py-10 sm:py-14 lg:grid-cols-[0.9fr_1.1fr] lg:gap-14 lg:py-16 xl:gap-20">
          <div className="relative sm:max-lg:pr-[34%]">
            <SectionLabel>Contact MechMitra</SectionLabel>
            <h1 className="mt-4 text-[clamp(2.15rem,9vw,2.75rem)] font-extrabold leading-[1.1] tracking-[-0.04em] lg:text-[clamp(2.75rem,4.4vw,4.25rem)]">
              How can <span className="block text-cyan-700">we help?</span>
            </h1>
            <p className="mt-5 max-w-md text-base leading-7 text-slate-600 sm:text-lg sm:leading-8">
              Ask a question about your account, share feedback or tell us about your workshop.
            </p>
            <InfoLink to="/request" className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-bold text-cyan-700 hover:text-cyan-900">
              Need a mechanic? Start a request <InfoIcon name="arrow" className="size-[18px] shrink-0" />
            </InfoLink>
            <img src={envelope} alt="" width="768" height="512"
              className="absolute right-0 top-10 w-[32%] max-w-36 sm:top-1/2 sm:max-w-60 sm:-translate-y-1/2 lg:static lg:mt-6 lg:w-[72%] lg:max-w-[330px] lg:translate-y-0" />
          </div>
          <ContactForm />
        </PageWidth>
      </section>

      <PageWidth className="grid gap-6 py-14 sm:py-20 lg:grid-cols-[0.7fr_1.3fr] lg:gap-16">
        <div>
          <SectionLabel>Quick answers</SectionLabel>
          <h2 className="mt-4 max-w-sm text-3xl font-extrabold leading-tight tracking-tight sm:text-[40px]">
            Frequently asked questions
          </h2>
        </div>
        <div className="divide-y divide-slate-200 border-y border-slate-200">
          {questions.map(({ title, answer }) => (
            <details key={title} className="group">
              <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-4 py-5 font-bold transition-colors hover:text-cyan-700 [&::-webkit-details-marker]:hidden">
                {title}
                <InfoIcon name="plus" className="size-5 shrink-0 text-cyan-700 transition-transform group-open:rotate-45" />
              </summary>
              <p className="pb-6 pr-6 text-[15px] leading-7 text-slate-600 [&_a]:font-bold [&_a]:text-cyan-700 [&_a]:underline">
                {answer}
              </p>
            </details>
          ))}
        </div>
      </PageWidth>
    </InfoPage>
  );
}
