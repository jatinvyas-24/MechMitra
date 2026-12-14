import InfoPage, { ActionLink, InfoIcon, InfoLink, PageWidth, SectionLabel } from "../components/InfoPage";
import roadsideImage from "../assets/roadside-assistance.jpg";
import mechanicImage from "../assets/mechanic-partner.jpeg";

const audiences = [
  {
    icon: "people",
    title: "For drivers and riders",
    body: "You know what you heard, saw or felt. A short description, a photo and a location pin can explain the problem even if you don’t know which part failed.",
  },
  {
    icon: "wrench",
    title: "For local mechanics",
    body: "Knowing the vehicle, the symptoms and the nearest street helps a mechanic decide what tools to bring and whether a roadside repair is possible.",
  },
];

export default function About() {
  return (
    <InfoPage>
      <section className="bg-[#f3f7fb]">
        <PageWidth className="grid items-center gap-9 py-10 sm:py-14 lg:grid-cols-[0.9fr_1.1fr] lg:gap-14 lg:py-[5vw] 2xl:py-20">
          <div>
            <SectionLabel>About MechMitra</SectionLabel>
            <h1 className="mt-5 text-[clamp(2.6rem,5vw,4.75rem)] font-extrabold leading-[1.08] tracking-[-0.045em]">
              Your friend <span className="block text-cyan-700">on the road.</span>
            </h1>
            <p className="mt-5 max-w-lg text-base leading-7 text-slate-600 sm:text-lg sm:leading-8">
              Mitra means friend. We built MechMitra to make finding a local mechanic feel as simple
              as calling a friend when your bike or car breaks down.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
              <ActionLink to="/request">Get mechanic help</ActionLink>
              <InfoLink to="/features" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-[#103a5a] hover:text-cyan-700">
                Explore features <InfoIcon name="diagonal" className="size-4" />
              </InfoLink>
            </div>
          </div>
          <img
            src={roadsideImage}
            alt="A mechanic talking to a driver beside her car on a neighbourhood street"
            width="1448" height="1086" fetchPriority="high"
            className="aspect-[4/3] w-full rounded-3xl object-cover sm:rounded-[32px]"
          />
        </PageWidth>
      </section>

      <PageWidth className="grid gap-9 py-14 sm:py-20 lg:grid-cols-[0.9fr_1.1fr] lg:gap-14 lg:py-24">
        <section>
          <SectionLabel>Why we built it</SectionLabel>
          <h2 className="mt-4 max-w-md text-balance text-3xl font-extrabold leading-tight tracking-tight sm:text-[40px]">
            “Do you know a mechanic nearby?”
          </h2>
          <p className="mt-5 max-w-lg leading-7 text-slate-600">
            It’s an easy question on your own street. A few kilometres from home, even describing
            where you’re parked can be hard. MechMitra starts with the details both sides need.
          </p>
        </section>
        <div className="divide-y divide-slate-200">
          {audiences.map(({ icon, title, body }) => (
            <section key={title} className="flex items-start gap-4 py-7 first:pt-0 last:pb-0 sm:gap-5">
              <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-cyan-50 text-cyan-700">
                <InfoIcon name={icon} className="size-6" />
              </span>
              <div>
                <h3 className="text-lg font-bold sm:text-xl">{title}</h3>
                <p className="mt-2 text-[15px] leading-7 text-slate-600">{body}</p>
              </div>
            </section>
          ))}
        </div>
      </PageWidth>

      <PageWidth className="pb-14 sm:pb-20">
        <section className="relative isolate overflow-hidden rounded-3xl border border-slate-200 bg-[#f6f8fa]">
          <img src={mechanicImage} alt="" loading="lazy"
            className="absolute inset-y-0 right-0 -z-20 hidden h-full w-auto max-w-none sm:block" />
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-linear-to-r from-[#f6f8fa] from-45% to-transparent to-75%" />
          <div className="px-6 py-9 sm:w-[60%] sm:p-10 lg:p-14">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl lg:text-4xl">Run a local garage?</h2>
            <p className="mt-3 max-w-md leading-7 text-slate-600">
              Tell us where you work and the repairs you handle. We’d love to hear from mechanics who offer roadside assistance.
            </p>
            <InfoLink to="/mechanic/signup" className="mt-6 inline-flex min-h-12 items-center gap-3 rounded-xl bg-[#103a5a] px-5 text-sm font-bold text-white transition-colors hover:bg-[#0a2d48]">
              Partner with us <InfoIcon name="arrow" className="size-[18px]" />
            </InfoLink>
          </div>
        </section>
      </PageWidth>
    </InfoPage>
  );
}
