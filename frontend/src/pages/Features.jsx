import { useState } from "react";
import InfoPage, { ActionLink, InfoIcon, InfoLink, PageWidth, SectionLabel } from "../components/InfoPage";
import locationMap from "../assets/location-map.jpg";
import vehicles from "../assets/vehicle-types.jpg";
import photos from "../assets/problem-photos.jpg";
import priority from "../assets/service-priority.jpg";

const features = [
  {
    icon: "pin",
    title: "Street and map location",
    text: "Use your phone’s location to find the nearest street. Check the pin in Google Maps, then refresh it if you’ve moved.",
    image: locationMap,
    alt: "A location pin marking a car on a neighbourhood street",
  },
  {
    icon: "wrench",
    title: "Bike and car support",
    text: "Choose your vehicle and the closest match for the problem. If you’re unsure, choose Other and describe what you noticed in your own words.",
    image: vehicles,
    alt: "A car and a scooter beside a mechanic’s toolbox",
  },
  {
    icon: "camera",
    title: "Photos of the problem",
    text: "A photo can show a flat tyre or a dashboard warning light. Add up to three images, preview them and remove any you don’t need.",
    image: photos,
    alt: "A camera beside photos of a scooter and a flat car tyre",
  },
  {
    icon: "clock",
    title: "Normal or urgent assistance",
    text: "Choose Normal for standard help, or Urgent if you’re stranded and need immediate attention. This tells the mechanic how time-sensitive the repair is.",
    image: priority,
    alt: "A stopwatch with a yellow lightning bolt",
  },
];

const services = [
  ["bike", "Bike repair", "/services/bike-repair"],
  ["car", "Car repair", "/services/car-repair"],
  ["tyre", "Tyre repair", "/services/tyre-repair"],
  ["battery", "Battery help", "/services/battery-assistance"],
  ["wrench", "Engine repair", "/services/engine-repair"],
];

export default function Features() {
  const [active, setActive] = useState(features[0]);
  const [expanded, setExpanded] = useState(true);

  return (
    <InfoPage>
      <PageWidth className="py-10 sm:py-14 lg:pb-20">
        <header className="mb-8 text-center sm:mb-12">
          <SectionLabel>MechMitra features</SectionLabel>
          <h1 className="mt-4 text-balance text-[clamp(2.25rem,4vw,3.75rem)] font-extrabold leading-[1.12] tracking-[-0.04em]">
            A simpler way to <span className="text-cyan-700">ask for help.</span>
          </h1>
        </header>

        <section aria-label="Repair request features" className="grid items-center gap-7 md:grid-cols-2 md:gap-9 lg:grid-cols-[1.08fr_0.92fr] lg:gap-[6vw]">
          <img id="feature-preview" src={active.image} alt={active.alt}
            width="1448" height="1086" fetchPriority="high"
            className="mx-auto aspect-[4/3] w-full max-w-lg rounded-3xl bg-slate-100 object-cover lg:max-w-none lg:rounded-[32px]" />
          <div>
            <div className="divide-y divide-slate-200">
              {features.map((feature) => {
                const selected = expanded && feature === active;
                return (
                  <div key={feature.icon} className="py-4 first:pt-0 sm:py-5">
                    <h2>
                      <button
                        type="button" aria-expanded={selected}
                        aria-controls={`feature-${feature.icon} feature-preview`}
                        onClick={() => {
                          setActive(feature);
                          setExpanded(!selected);
                        }}
                        className="flex w-full cursor-pointer items-center gap-3 rounded-lg text-left text-base font-bold leading-snug transition-colors hover:text-cyan-700 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-700 aria-expanded:text-cyan-700 sm:gap-4 sm:text-lg lg:text-xl"
                      >
                        <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${selected ? "bg-cyan-700 text-white" : "bg-slate-100 text-[#103a5a]"}`}>
                          <InfoIcon name={feature.icon} className="size-[22px]" />
                        </span>
                        {feature.title}
                        <InfoIcon name="down" className={`ml-auto size-[18px] shrink-0 ${selected ? "rotate-180" : "text-slate-500"}`} />
                      </button>
                    </h2>
                    <p id={`feature-${feature.icon}`} hidden={!selected} className="mt-1.5 pl-[52px] text-[15px] leading-7 text-slate-600 sm:pl-14">
                      {feature.text}
                    </p>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 flex sm:mt-5">
              <ActionLink to="/request">Start a repair request</ActionLink>
            </div>
          </div>
        </section>
      </PageWidth>

      <section className="bg-[#f3f7fb]">
        <PageWidth className="py-12 sm:py-16">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Explore our services</h2>
            <InfoLink to="/contact" className="inline-flex min-h-11 items-center gap-2 text-sm font-bold text-cyan-700 hover:text-cyan-900">
              Have a question? Contact us <InfoIcon name="arrow" className="size-4" />
            </InfoLink>
          </div>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
            {services.map(([icon, title, path]) => (
              <InfoLink key={path} to={path}
                className="group flex min-h-20 items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 font-bold transition-colors hover:border-cyan-600 hover:text-cyan-700">
                <InfoIcon name={icon} className="size-6 shrink-0 text-cyan-700" />
                {title}
                <InfoIcon name="diagonal" className="ml-auto size-4 shrink-0 text-slate-400 group-hover:text-cyan-700" />
              </InfoLink>
            ))}
          </div>
        </PageWidth>
      </section>
    </InfoPage>
  );
}
